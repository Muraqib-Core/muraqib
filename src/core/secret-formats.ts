/**
 * Secret types and the shared table of known token formats.
 *
 * One table feeds both free-text scanning (`secret-detector`) and whole-value checks
 * (`secret-values`), so a format added once is recognised everywhere. Pure: no I/O.
 */

/** Kinds of secret that can be detected. */
export type SecretType =
  | "api_key"
  | "bearer_token"
  | "basic_auth"
  | "url_credential"
  | "password"
  | "private_key"
  | "db_credential"
  | "oauth_token"
  | "pii"
  | "certificate"
  | "webhook_secret";

/** Detected secret with location and severity. */
export interface DetectedSecret {
  /** Type of secret (api_key, password, private_key, etc.) */
  type: SecretType;
  /** Matched text, masked so the secret itself is never exposed */
  pattern: string;
  /** File location if found */
  file?: string | undefined;
  /** Line number if found */
  line?: number | undefined;
  /** Confidence level (0-1) */
  confidence: number;
  /** Description of the secret */
  description: string;
}

/** A {@link DetectedSecret} that also says whether it is strong enough to block a commit. */
export interface SecretMatch extends DetectedSecret {
  /** True for credentials that are almost certainly real; false for advisory or heuristic hits. */
  blocking: boolean;
  /** True when a weak match is certainly the password of a database on a public host (see `remote-database.ts`). It is filtered like a weak match and reported like a blocking one. */
  remoteDatabase?: boolean;
  /** Set for credential assignments (`password = "..."`): true when the quoted value contains whitespace, which sentences and error messages do and credentials do not. The value itself is never exposed. */
  valueHasWhitespace?: boolean;
}

/** Options for {@link findSecrets}. */
export interface FindSecretsOptions {
  file?: string | undefined;
  /** The whole text when the scanned content is it with some lines blanked; read to look around a match. */
  context?: string | undefined;
  /** Reported for every match; computed from the match position when omitted. */
  line?: number | undefined;
  /** Include weak heuristics such as the numeric "PII" pattern (default true). */
  includeHeuristics?: boolean | undefined;
  /** Drop password assignments whose value reads as a label (data files: locale strings, schemas; default false). */
  skipLabelValues?: boolean | undefined;
  /** Drop credential assignments whose value is an obvious placeholder (default false). */
  ignorePlaceholders?: boolean | undefined;
}

// ---------------------------------------------------------------------------
// Token formats: one table feeds both free-text scanning and whole-value checks
// ---------------------------------------------------------------------------

/** How a token format is recognised when it is the entire value of an env/package entry. */
export type ValueForm = "anchored" | "contains" | "none";

export interface TokenFormat {
  /** Regex source for the token as it appears in text (no anchors, no flags). */
  source: string;
  type: SecretType;
  confidence: number;
  /** Blocking formats are credentials; non-blocking ones are public by design or ambiguous. */
  blocking: boolean;
  description: string;
  /** Whole-value form for env/package checks; `none` for formats that are not secrets there. */
  valueForm: ValueForm;
  /** Text every match holds. A line without it skips the regex, so a long list of formats stays fast. */
  hint?: string;
  /** Extra check applied to text matches only. */
  verify?: (match: string) => boolean;
}

/**
 * Real keys mix letters and digits and hold a long unbroken run; this rejects kebab-case identifiers that merely start
 * with `sk-`, such as the `sk-circle-fade-dot-12-delay` classes of a spinner stylesheet.
 */
const looksLikeSkKey = (match: string): boolean => /[A-Za-z]/.test(match) && /\d/.test(match) && /[A-Za-z0-9]{12}/.test(match);

/** What comes before the random part of an issued token: a word prefix, or a URL up to its last segment. */
const ISSUER_PREFIX = /^(?:https:\/\/.*\/|(?:rk_live|lin_api|do[opr]_v1|[a-z]+)_|glpat-|pypi-AgEIcHlwaS5vcmc|SG\.|AccountKey=)/;

/** Judges the random part of a token, without its prefix. */
type BodyCheck = (body: string) => boolean;

/** A random body mixes letters and digits; an identifier that shares the prefix usually does not. */
const hasLettersAndDigits: BodyCheck = (body) => /[A-Za-z]/.test(body) && /\d/.test(body);

/** The prefix is unmistakable and the body is short, so one with no digit counts when it has both cases (1 key in 30). */
const isMixed: BodyCheck = (body) => /[A-Za-z]/.test(body) && (/\d/.test(body) || (/[a-z]/.test(body) && /[A-Z]/.test(body)));

/** Fewest letters of each case in a random body of 34 letters; a camelCase name has far fewer capitals. */
const MIN_LETTERS_PER_CASE = 8;
/** Hugging Face tokens hold letters only, so digits cannot be asked for. */
const hasBothCasesOften: BodyCheck = (body) => [/[a-z]/g, /[A-Z]/g].every((letters) => (body.match(letters)?.length ?? 0) >= MIN_LETTERS_PER_CASE);

/** A credential with a prefix only its issuer uses. */
function issuedToken(hint: string, source: string, description: string, options: { type?: SecretType; body?: BodyCheck } = {}): TokenFormat {
  const { type = "api_key", body = hasLettersAndDigits } = options;
  return { hint, source, type, confidence: 0.95, blocking: true, valueForm: "anchored", description, verify: (match) => body(match.replace(ISSUER_PREFIX, "")) };
}

export const TOKEN_FORMATS: readonly TokenFormat[] = [
  { source: "\\bsk_live_[A-Za-z0-9]{20,40}\\b", type: "api_key", confidence: 0.95, blocking: true, valueForm: "anchored", description: "Stripe secret key" },
  issuedToken("rk_live_", "\\brk_live_[A-Za-z0-9]{20,}\\b", "Stripe restricted key"),
  issuedToken("npm_", "\\bnpm_[A-Za-z0-9]{36}\\b", "npm access token"),
  issuedToken("glpat-", "\\bglpat-[A-Za-z0-9_-]{20,}", "GitLab personal access token", { body: isMixed }),
  issuedToken("SG.", "\\bSG\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])", "SendGrid API key"),
  issuedToken("hf_", "\\bhf_[A-Za-z0-9]{34}\\b", "Hugging Face token", { body: hasBothCasesOften }),
  issuedToken("gsk_", "\\bgsk_[A-Za-z0-9]{40,}\\b", "Groq API key"),
  issuedToken("shp", "\\bshp(?:at|ss|ca|pa)_[a-fA-F0-9]{32}\\b", "Shopify token"),
  issuedToken("_v1_", "\\bdo[opr]_v1_[a-f0-9]{64}\\b", "DigitalOcean token"),
  issuedToken("sbp_", "\\bsbp_[a-f0-9]{40}\\b", "Supabase access token"),
  issuedToken("lin_api_", "\\blin_api_[A-Za-z0-9]{40}\\b", "Linear API key"),
  issuedToken("pypi-", "\\bpypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,}", "PyPI upload token"),
  issuedToken("hooks.slack.com/", "https://hooks\\.slack\\.com/services/T[A-Z0-9]{6,}/B[A-Z0-9]{6,}/[A-Za-z0-9]{20,}", "Slack webhook URL", { type: "webhook_secret", body: isMixed }),
  issuedToken("/api/webhooks/", "https://(?:ptb\\.|canary\\.)?discord(?:app)?\\.com/api/webhooks/\\d{17,20}/[A-Za-z0-9_-]{60,}", "Discord webhook URL", { type: "webhook_secret", body: isMixed }),
  issuedToken("AccountKey=", "\\bAccountKey=[A-Za-z0-9+/]{86}==", "Azure storage account key"),
  { source: "\\bpk_live_[A-Za-z0-9]{20,40}\\b", type: "api_key", confidence: 0.9, blocking: false, valueForm: "none", description: "Stripe public key" },
  { source: "\\bgh[pousr]_[A-Za-z0-9]{30,}\\b", type: "api_key", confidence: 0.98, blocking: true, valueForm: "anchored", description: "GitHub personal access token" },
  { source: "\\bgithub_pat_[A-Za-z0-9_]{22,}\\b", type: "api_key", confidence: 0.98, blocking: true, valueForm: "anchored", description: "GitHub fine-grained token" },
  { source: "\\b(?:AKIA|ASIA)[0-9A-Z]{16}\\b", type: "api_key", confidence: 0.95, blocking: true, valueForm: "anchored", description: "AWS access key ID" },
  { source: "-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----", type: "private_key", confidence: 0.99, blocking: true, valueForm: "contains", description: "Private key PEM block" },
  { source: "-----BEGIN CERTIFICATE-----", type: "certificate", confidence: 0.98, blocking: false, valueForm: "none", description: "SSL/TLS certificate" },
  { source: "\\bxox[baprs]-[A-Za-z0-9-]{10,}", type: "oauth_token", confidence: 0.95, blocking: true, valueForm: "anchored", description: "Slack token" },
  { source: "\\bsk-[A-Za-z0-9_-]{20,}", type: "api_key", confidence: 0.9, blocking: true, valueForm: "anchored", description: "API secret key (sk- prefix)", verify: looksLikeSkKey },
  { source: "\\bAIza[0-9A-Za-z_-]{35}", type: "api_key", confidence: 0.85, blocking: false, valueForm: "anchored", description: "Google API key" },
  { source: "(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+", type: "oauth_token", confidence: 0.8, blocking: false, valueForm: "anchored", description: "JSON Web Token" },
];

/** Whole-value matchers for env/package entries, derived from {@link TOKEN_FORMATS}. */
export const SECRET_VALUE_PATTERNS: readonly RegExp[] = TOKEN_FORMATS.flatMap((format) => {
  if (format.valueForm === "none") return [];
  return [new RegExp(format.valueForm === "anchored" ? `^(?:${format.source})$` : format.source)];
});
