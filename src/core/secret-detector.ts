/**
 * Unified secret detection.
 *
 * One module answers every "is this a secret?" question in Muraqib:
 * - free-text scanning for known token formats and credential assignments ({@link findSecrets},
 *   {@link detectSecretsInText}), used by {@link SecretGuard} and the git pre-commit hook;
 * - whole-value classification of `.env` and `package.json` values ({@link isExposedEnvValue},
 *   {@link isExposedPackageValue}), used by `ConfigGuard`.
 *
 * Both views share one table of token formats, so a format added once is recognised in a source
 * file, in an `.env` value and in a staged diff. Everything here is pure: no I/O, no globals.
 */

import { decodeBasicCredentials, MIN_BASIC_TOKEN_LENGTH, parseCredentialPair } from "./basic-credentials.js";
import { TOKEN_FORMATS } from "./secret-formats.js";
import { isRemoteDatabasePassword, isRemoteDatabaseUrl } from "./remote-database.js";
import { isKeyMaterialName, looksLikeNamedKeyValue } from "./secret-named-keys.js";
import { createLazyLineLocator, type LineLocator } from "../utils/line-index.js";
import { isKnownExampleValue, isPlaceholderToken, KNOWN_EXAMPLE_VALUES, isFakeTestValue } from "../utils/known-example-values.js";
import { isTestOrFixturePath } from "../utils/non-production-path.js";
import type { DetectedSecret, FindSecretsOptions, SecretMatch, SecretType } from "./secret-formats.js";
import {
  isExposedEnvValue, isLocalDefaultCredentialUrl, isPlaceholder, isSamplePassword, isSensitiveKey, isVariableReference, safeDecode,
  shannonEntropy, tryParseUrl,
} from "./secret-values.js";

export type { DetectedSecret, FindSecretsOptions, SecretMatch, SecretType } from "./secret-formats.js";
export {
  isExposedEnvValue,
  isExposedPackageValue,
  isNonSecretLiteral,
  isPlaceholder,
  isSensitiveKey,
  looksLikeHighEntropySecret,
  matchesSecretPattern,
  shannonEntropy,
  tokenizeKey,
  tryParseUrl,
  urlCarriesSecret,
} from "./secret-values.js";

// ---------------------------------------------------------------------------
// Credential assignments and heuristics (text only)
// ---------------------------------------------------------------------------

interface AssignmentRule {
  regex: RegExp;
  type: SecretType;
  confidence: number;
  description: string;
  /** Capture group holding the assigned value, when the rule has one. */
  valueGroup?: number;
  /** Weak signal that is skipped when `includeHeuristics` is false. */
  heuristic?: boolean;
  /** Decides whether a match is strong enough to block; defaults to advisory. */
  blocking?: (value: string, match: RegExpMatchArray) => boolean;
  /** Drops a match whose value or key does not qualify (the rule's own definition of "looks like a secret"). */
  qualifies?: (value: string, match: RegExpMatchArray) => boolean;
  /** Drops the match when an earlier rule already reported text that contains its value, so one secret yields one match. */
  skipWhenCovered?: boolean;
  /**
   * The rule is keyed by a word such as `password`, so its value may be a UI label (`"password": "Password"`). Holds the
   * capture group of the quote closing a quoted key: such a match, like any match under `skipLabelValues`, is dropped
   * when its value reads as a label.
   */
  quotedKeyGroup?: number;
  /** Whether a match at `index` of `text` is certainly the password of a remote database. */
  remoteDatabase?: (text: string, index: number, value: string) => boolean;
}

/** Shortest value of a quoted or data-file key that counts as a credential. */
const MIN_DATA_PASSWORD_LENGTH = 6;
/** Letters and separators only: a translation, a field type or a message key (`Password`, `auth.password.label`). */
const LABEL_VALUE = /^[\p{L}\p{M}_.:-]*$/u;

/** A dotted translation key that names a password field: `label.password`, `message.no-match-password`. */
const MESSAGE_KEY = /^[a-z]+(?:[-_][a-z]+)*(?:\.[a-z]+(?:[-_][a-z]+)*)*\.(?:[a-z]+[-_])*(?:password|passwd|pwd)$/i;

/** Letters of scripts other than Latin: Arabic, Han, Kana, Khmer, Cyrillic, ... */
const NON_LATIN_LETTERS = /(?!\p{Script=Latin})\p{L}/gu;
const LETTERS = /\p{L}/gu;

/** Most of the letters are not Latin, so the value is a sentence of a translation and not a typed credential. */
function isTranslatedText(value: string): boolean {
  const other = value.match(NON_LATIN_LETTERS)?.length ?? 0;
  return other * 2 > (value.match(LETTERS)?.length ?? 0);
}

/** Whether a value stored under a `password`-like key is a label or a sample rather than a credential. */
const isLabelValue = (value: string): boolean =>
  value.length < MIN_DATA_PASSWORD_LENGTH || isPlaceholder(value) || isSampleCredential(value) || LABEL_VALUE.test(value) || isTranslatedText(value);

/**
 * A `password`-keyed match that is a UI label: any label value under a quoted key or in a data file, and in code the
 * message key of a translation (`password: 'label.password'`).
 */
function isUiLabelMatch(quotedKeyGroup: number | undefined, match: RegExpMatchArray, value: string, dataFile: boolean): boolean {
  if (quotedKeyGroup === undefined) return false;
  return MESSAGE_KEY.test(value) || ((dataFile || match[quotedKeyGroup] !== "") && isLabelValue(value));
}

/** A value that says it is a stand-in: `MOCK_STRIPE_WEBHOOK_SECRET`, `FAKE_PASSWORD`. */
const DECLARED_STAND_IN = /^(?:MOCK|FAKE|DUMMY)_[A-Z0-9_]+$/;

/**
 * A quote or bracket closing a key (`"password":`, `data["password"] =`), then an optional TypeScript `string`
 * annotation (`password: string =`). The quote is captured. No two adjacent parts can match the same text, so it
 * stays linear.
 */
const KEY_SUFFIX = `(["']?)\\]?(?:(?:\\s*[?!])?\\s*:\\s*[Ss]tring(?:\\s*\\|\\s*(?:null|undefined))*)?`;

const PASSWORD_ASSIGNMENT = new RegExp(`(password|passwd|pwd)${KEY_SUFFIX}\\s*[=:]\\s*(['"])([^'"]+)\\3`, "gi");
const DATABASE_ASSIGNMENT = new RegExp(`(DATABASE_URL|DB_PASSWORD|DATABASE_PASSWORD)${KEY_SUFFIX}\\s*[=:]\\s*(['"])([^'"]+)\\3`, "gi");


/** The credential part of a value: the password of a URL, otherwise the value itself. */
function credentialOf(value: string): string {
  const url = tryParseUrl(value);
  return url === undefined ? value : safeDecode(url.password);
}

const isSampleCredential = (value: string): boolean => {
  const credential = credentialOf(value).toLowerCase();
  return isSamplePassword(credential);
};

/** A quoted assignment is blocking when its value is long, not a placeholder and not a sample. */
const isRealLookingValue = (value: string): boolean =>
  value.length >= 16 && !isPlaceholder(value) && !isSampleCredential(value) && !isPlaceholderToken(value) && !KNOWN_EXAMPLE_VALUES.has(value);

/** Shortest token that counts after `Bearer`: real tokens are far longer, prose such as `Missing Bearer token` is not. */
const MIN_BEARER_TOKEN_LENGTH = 20;
/**
 * `Bearer <token>` where the token ends at whitespace, the end of the text, a closing quote or backtick
 * (`"Bearer abc..."`), or `)`, `,`, `;`. A `${...}` interpolation is not a token character, so it never matches.
 */
const BEARER_TOKEN = new RegExp(`Bearer\\s+[A-Za-z0-9\\-._~+/]{${MIN_BEARER_TOKEN_LENGTH},}=*(?=[\\s'"\`),;]|$)`, "g");

/**
 * `Basic <base64>` where the value ends at whitespace, the end of the text, a quote or backtick, or `)`, `,`, `;`.
 * `Basic ${x}` never matches (`$` and `{` are not base64) and `"Basic " + x` has no value after the space.
 */
const BASIC_TOKEN = new RegExp(`\\bBasic\\s+([A-Za-z0-9+/]{${MIN_BASIC_TOKEN_LENGTH},}={0,2})(?=[\\s'"\`),;]|$)`, "g");

/** The password of a Basic credential is a real one: not a placeholder and not a sample such as `password` or `admin`. */
const isRealPassword = (password: string, user: string): boolean =>
  !isPlaceholder(password) && !isSampleCredential(password) && password.toLowerCase() !== user.toLowerCase();

/** `Basic <base64>` whose decoded value is `user:password` with a real password. */
const isBasicHeaderValue = (encoded: string): boolean => {
  const pair = decodeBasicCredentials(encoded);
  return pair !== undefined && isRealPassword(pair.password, pair.user);
};

/** Shortest password that counts in a quoted `user:password`: a shorter one is mostly a time (`12:30`), a ratio or a label. */
const MIN_QUOTED_PASSWORD_LENGTH = 6;

/** Quoted `user:password` text that is a credential: both sides filled, a real password, nothing interpolated. */
const isQuotedCredential = (text: string): boolean => {
  if (text.includes("${")) return false;
  const pair = parseCredentialPair(text);
  return pair !== undefined && pair.password.length >= MIN_QUOTED_PASSWORD_LENGTH && isRealPassword(pair.password, pair.user);
};

/**
 * `Buffer.from("user:password").toString("base64")`: a plain quoted text, no encoding argument other than utf8,
 * and `.toString("base64")` in the same expression (hex and other encodings build something else).
 */
const BASIC_FROM_BUFFER = /\bBuffer\.from\(\s*(['"])([^'"\n]+)\1\s*(?:,\s*['"]utf-?8['"]\s*)?\)\s*\.toString\(\s*['"]base64['"]\s*\)/g;
/** `btoa("user:password")`. */
const BASIC_FROM_BTOA = /\bbtoa\(\s*(['"])([^'"\n]+)\1\s*\)/g;

/**
 * `scheme://user:password@host` (the user may be empty, as in `redis://:password@host`): user and password without `$ { } < > [ ] *` (a template or a mask is not a
 * credential), a host after the `@`. Group 2 is the password.
 */
const URL_CREDENTIAL = /(?<![a-z0-9+.-])[0-9+.-]*[a-z][a-z0-9+.-]*:\/\/([^\s:/@'"`${}<>[\]*]*):([^\s/@'"`${}<>[\]*]+)@(?=[^\s'"`/?#@])/gi;

/** Shortest literal that counts as key material for a secret-named assignment: below it, words and short ids are far more common than keys. */
const MIN_SECRET_LITERAL_LENGTH = 32;
/** Shannon entropy (bits per character) below which a literal reads as words or repetition, not random key material. */
const MIN_SECRET_LITERAL_ENTROPY = 3.5;
/** Words that mark a value as sample data, wherever they sit in it (`your-api-key-here`, `dummy_secret_...`). */
const SAMPLE_VALUE_WORDS = /your|example|dummy|test|fake|mock|sample|placeholder|change-?me|xxx/i;

/** A value that cannot be key material whatever its name: interpolated, a sample, a URL or a path. */
const isNotKeyMaterial = (value: string): boolean =>
  value.includes("${") || isPlaceholder(value) || isSampleCredential(value) || SAMPLE_VALUE_WORDS.test(value) ||
  value.includes("://") || /^(?:[A-Za-z]:)?[\\/~.]/.test(value);

/** A value that reads as random key material: long, one token, mixed characters with a digit and high entropy. */
function looksLikeSecretLiteral(value: string): boolean {
  if (value.length < MIN_SECRET_LITERAL_LENGTH || /\s/.test(value)) return false;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(value)).length;
  return classes >= 2 && /\d/.test(value) && shannonEntropy(value) >= MIN_SECRET_LITERAL_ENTROPY;
}

/** Whether a quoted literal assigned to `name` is a hardcoded key. */
function isSecretNamedLiteral(name: string, value: string): boolean {
  if (isNotKeyMaterial(value)) return false;
  if (isSensitiveKey(name, new Set()) && looksLikeSecretLiteral(value)) return true;
  return isKeyMaterialName(name) && looksLikeNamedKeyValue(value);
}

/**
 * Key (optionally quoted, optionally with a TS type annotation) followed by `=` or `:` and a quoted literal.
 * Groups: 1 key, 2 closing quote of a quoted key, 3 opening quote of the value, 4 value. The lookbehind starts a
 * match only at the beginning of a word, so a long run of word characters is scanned once, not once per position.
 */
const SECRET_NAMED_ASSIGNMENT = /(?<![\w$-])([A-Za-z_$][\w$-]*)(['"]?)\s*(?::\s*[A-Za-z_$][\w$.<>[\]|]*\s*)?[=:]\s*(['"])([^'"\n]+)\3/g;

const ASSIGNMENT_RULES: readonly AssignmentRule[] = [
  { regex: BEARER_TOKEN, type: "bearer_token", confidence: 0.75, description: "Bearer authentication token" },
  { regex: PASSWORD_ASSIGNMENT, type: "password", confidence: 0.7, description: "Password assignment", valueGroup: 4, quotedKeyGroup: 2, remoteDatabase: isRemoteDatabasePassword },
  {
    regex: DATABASE_ASSIGNMENT,
    type: "db_credential", confidence: 0.85, description: "Database connection credential", valueGroup: 4,
    blocking: (value, match) => isExposedEnvValue(match[1] ?? "DATABASE_URL", value, new Set()) && !isSampleCredential(value),
  },
  {
    regex: /(['"]?)oauth_token\1\s*[=:]\s*(['"])([^'"]+)\2/gi, type: "oauth_token", confidence: 0.9,
    description: "OAuth access token", valueGroup: 3, blocking: isRealLookingValue,
  },
  {
    regex: BASIC_TOKEN, type: "basic_auth", confidence: 0.7, description: "HTTP Basic authentication credential",
    valueGroup: 1, skipWhenCovered: true, qualifies: isBasicHeaderValue,
  },
  {
    regex: BASIC_FROM_BUFFER, type: "basic_auth", confidence: 0.65, description: "HTTP Basic credential encoded in code",
    valueGroup: 2, skipWhenCovered: true, qualifies: isQuotedCredential,
  },
  {
    regex: BASIC_FROM_BTOA, type: "basic_auth", confidence: 0.65, description: "HTTP Basic credential encoded in code",
    valueGroup: 2, skipWhenCovered: true, qualifies: isQuotedCredential,
  },
  {
    regex: URL_CREDENTIAL, type: "url_credential", confidence: 0.7, description: "Credentials embedded in a URL",
    valueGroup: 2, skipWhenCovered: true, qualifies: (password, match) => isRealPassword(password, match[1] ?? ""), remoteDatabase: isRemoteDatabaseUrl,
  },
  { regex: /\b\d{1,5}[-.]?\d{1,5}[-.]?\d{1,5}[-.]?\d{1,5}\b(?![\d.-])/g, type: "pii", confidence: 0.5, description: "Potential IP address or SSN-like pattern", heuristic: true },
  {
    regex: /webhook_secret\s*[=:]\s*(['"])([^'"]+)\1/gi, type: "webhook_secret", confidence: 0.9,
    description: "Webhook secret key", valueGroup: 2, blocking: isRealLookingValue,
  },
  {
    regex: SECRET_NAMED_ASSIGNMENT, type: "api_key", confidence: 0.6,
    description: "Secret-named key assigned a hardcoded literal", valueGroup: 4, skipWhenCovered: true,
    qualifies: (value, match) => isSecretNamedLiteral(match[1] ?? "", value),
  },
];

interface TextRule {
  regex: RegExp;
  type: SecretType;
  confidence: number;
  description: string;
  blocking: (value: string, match: RegExpMatchArray) => boolean;
  valueGroup?: number | undefined;
  heuristic: boolean;
  hint?: string | undefined;
  verify?: ((match: string) => boolean) | undefined;
  qualifies?: ((value: string, match: RegExpMatchArray) => boolean) | undefined;
  skipWhenCovered?: boolean | undefined;
  quotedKeyGroup?: number | undefined;
  remoteDatabase?: AssignmentRule["remoteDatabase"];
}

/** Token formats first (most specific), then assignments, in a stable order. */
const TEXT_RULES: readonly TextRule[] = [
  ...TOKEN_FORMATS.map((format): TextRule => ({
    regex: new RegExp(format.source, "g"),
    type: format.type,
    confidence: format.confidence,
    description: format.description,
    blocking: () => format.blocking,
    heuristic: false,
    hint: format.hint,
    verify: format.verify,
  })),
  ...ASSIGNMENT_RULES.map((rule): TextRule => ({
    regex: rule.regex,
    type: rule.type,
    confidence: rule.confidence,
    description: rule.description,
    blocking: rule.blocking ?? (() => false),
    valueGroup: rule.valueGroup,
    heuristic: rule.heuristic ?? false,
    qualifies: rule.qualifies,
    skipWhenCovered: rule.skipWhenCovered,
    quotedKeyGroup: rule.quotedKeyGroup,
    remoteDatabase: rule.remoteDatabase,
  })),
];

/** Longest run of stars in a masked value, so a match of thousands of characters cannot flood a report. */
const MAX_MASK_STARS = 40;

/** Shown instead of a password or another assigned value: always the same, so not even the length is told. */
export const HIDDEN_VALUE = "********";

/** Mask a token so only its edges remain: they name the kind of token. Never used for passwords (see {@link HIDDEN_VALUE}). */
export function maskSecret(secret: string): string {
  if (secret.length <= 8) return "*".repeat(secret.length);
  return `${secret.substring(0, 2)}${"*".repeat(Math.min(MAX_MASK_STARS, Math.max(3, secret.length - 5)))}${secret.substring(secret.length - 3)}`;
}

function toMatch(rule: TextRule, match: RegExpMatchArray, lineAt: LineLocator, options: FindSecretsOptions): SecretMatch {
  const matchedText = match[0];
  const value = rule.valueGroup === undefined ? matchedText : (match[rule.valueGroup] ?? matchedText);
  const line = options.line ?? (match.index === undefined ? undefined : lineAt(match.index));
  return {
    type: rule.type,
    // An assignment ends with the value, so its edges would show the last characters of a password.
    pattern: rule.valueGroup === undefined ? maskSecret(matchedText) : HIDDEN_VALUE,
    file: options.file,
    line,
    confidence: rule.confidence,
    description: rule.description,
    blocking: rule.blocking(value, match),
    ...(rule.valueGroup === undefined ? {} : { valueHasWhitespace: /\s/.test(value) }),
  };
}

/**
 * A documented example, an obvious placeholder or a local development URL with a default password is dropped when `ignorePlaceholders` is set (see `known-example-values.ts`):
 * a token-format match is judged as a whole, an assignment by its quoted value. In a test or fixture file (`options.file`)
 * a self-declared dummy (`isFakeTestValue`) is dropped too. A real-format key that is not a known example stays.
 */
function isDroppedPlaceholder(rule: TextRule, match: RegExpMatchArray, options: FindSecretsOptions): boolean {
  if (!options.ignorePlaceholders) return false;
  if (rule.heuristic && rule.valueGroup === undefined) return false;
  const value = match[rule.valueGroup ?? 0];
  if (value === undefined) return false;
  if (DECLARED_STAND_IN.test(value)) return true;
  if (options.file !== undefined && isTestOrFixturePath(options.file) && isFakeTestValue(value)) return true;
  if (rule.valueGroup === undefined) return isKnownExampleValue(value);
  return isPlaceholder(value) || isVariableReference(value) || KNOWN_EXAMPLE_VALUES.has(value) || isLocalDefaultCredentialUrl(value);
}

/** The rule's remote-database check at the place of the match; in `options.context` that is the same line and column. */
function isRemoteDatabaseMatch(rule: TextRule, match: RegExpMatchArray, content: string, options: FindSecretsOptions): boolean {
  if (rule.remoteDatabase === undefined || match.index === undefined) return false;
  const value = match[rule.valueGroup ?? 0] ?? "";
  if (options.context === undefined || options.context === content) return rule.remoteDatabase(content, match.index, value);
  const before = content.slice(0, match.index).split("\n");
  const start = options.context.split("\n").slice(0, before.length - 1).reduce((sum, line) => sum + line.length + 1, 0);
  return rule.remoteDatabase(options.context, start + (before.at(-1)?.length ?? 0), value);
}

/** The same URL credential for a local and a remote host is one finding, located at the first remote one. */
function relocateToRemote(known: SecretMatch, line: number): void {
  if (known.remoteDatabase === true) return;
  known.remoteDatabase = true;
  known.line = line;
}

/** Whether a rule can find anything here: heuristics may be off, and a format's {@link TextRule.hint} may be absent. */
function ruleRuns(rule: TextRule, content: string, options: FindSecretsOptions): boolean {
  if (rule.heuristic && options.includeHeuristics === false) return false;
  return rule.hint === undefined || content.includes(rule.hint);
}

/**
 * Find secrets in text, including whether each is strong enough to block a commit.
 *
 * @param content - Text to scan (a whole file, or a single line)
 * @param options - File/line to report and filtering switches
 * @returns One entry per distinct (type, text) match, in rule order
 */
export function findSecrets(content: string, options: FindSecretsOptions = {}): SecretMatch[] {
  const found: SecretMatch[] = [];
  const seen = new Map<string, SecretMatch>();
  const reportedText: string[] = [];
  const lineAt = createLazyLineLocator(content);
  for (const rule of TEXT_RULES) {
    if (!ruleRuns(rule, content, options)) continue;
    for (const match of content.matchAll(rule.regex)) {
      if (rule.verify && !rule.verify(match[0])) continue;
      if (isDroppedPlaceholder(rule, match, options)) continue;
      const value = rule.valueGroup === undefined ? match[0] : (match[rule.valueGroup] ?? match[0]);
      if (rule.qualifies && !rule.qualifies(value, match)) continue;
      if (isUiLabelMatch(rule.quotedKeyGroup, match, value, options.skipLabelValues === true)) continue;
      const key = `${rule.type}:${match[0]}`;
      const known = seen.get(key);
      if (known !== undefined) {
        if (isRemoteDatabaseMatch(rule, match, content, options)) relocateToRemote(known, options.line ?? lineAt(match.index));
        continue;
      }
      if (rule.skipWhenCovered && reportedText.some((text) => text.includes(value))) continue;
      const secret = toMatch(rule, match, lineAt, options);
      if (isRemoteDatabaseMatch(rule, match, content, options)) secret.remoteDatabase = true;
      seen.set(key, secret);
      reportedText.push(match[0]);
      found.push(secret);
    }
  }
  return found;
}

/**
 * Detect secrets in text content (every rule, placeholders included).
 *
 * @param content - Text content to scan for secrets
 * @param fileInfo - Optional file location information
 * @returns Array of detected secrets
 *
 * @example
 * ```typescript
 * const secrets = detectSecretsInText(`.env file content`, { file: '.env.example', line: 1 });
 * secrets.forEach(secret => console.log(`Found ${secret.type}: ${secret.description}`));
 * ```
 */
export function detectSecretsInText(content: string, fileInfo?: { file?: string; line?: number }): DetectedSecret[] {
  return findSecrets(content, { file: fileInfo?.file, line: fileInfo?.line }).map((match) => ({
    type: match.type,
    pattern: match.pattern,
    file: match.file,
    line: match.line,
    confidence: match.confidence,
    description: match.description,
  }));
}

/**
 * Scan environment variables for secrets.
 *
 * @param envObject - Object with environment variables
 * @returns Array of detected secrets
 */
export function detectSecretsInEnv(envObject: Record<string, string | undefined>): DetectedSecret[] {
  const secrets: DetectedSecret[] = [];
  const namePatterns = ["key", "secret", "password", "token", "api"];

  for (const [key, value] of Object.entries(envObject)) {
    if (!value) continue;

    if (namePatterns.some((pattern) => key.toLowerCase().includes(pattern))) {
      secrets.push({
        type: "api_key",
        pattern: HIDDEN_VALUE,
        confidence: 0.6,
        description: `Environment variable "${key}" contains sensitive-looking name`,
      });
    }

    for (const detected of detectSecretsInText(value)) secrets.push({ ...detected, file: key });
  }

  return secrets;
}

/** Risk assessment for a set of detected secrets. */
export interface SecretRisk {
  totalFound: number;
  criticalCount: number;
  highConfidence: DetectedSecret[];
  risk: "critical" | "high" | "medium" | "low" | "safe";
}

const CRITICAL_TYPES: readonly SecretType[] = ["private_key", "api_key", "password"];

/**
 * Get risk assessment for detected secrets.
 *
 * @param secrets - Array of detected secrets
 * @returns Risk assessment object
 */
export function assessSecretRisk(secrets: DetectedSecret[]): SecretRisk {
  const highConfidence = secrets.filter((s) => s.confidence >= 0.8);
  const criticalCount = secrets.filter((s) => CRITICAL_TYPES.includes(s.type)).length;

  let risk: SecretRisk["risk"] = "safe";
  if (criticalCount > 0) risk = "critical";
  else if (highConfidence.length > 0) risk = "high";
  else if (secrets.length > 3) risk = "medium";
  else if (secrets.length > 0) risk = "low";

  return { totalFound: secrets.length, criticalCount, highConfidence, risk };
}

