/**
 * Public-prefixed environment variables that are named like secrets.
 *
 * Bundlers copy every variable whose name starts with a public prefix (`NEXT_PUBLIC_`, `VITE_`, `REACT_APP_`,
 * `EXPO_PUBLIC_`, `GATSBY_`, `PUBLIC_`) into the JavaScript sent to the browser, whatever git or `.gitignore` say. So
 * `NEXT_PUBLIC_STRIPE_SECRET_KEY=sk_live_...` in an ignored `.env.local` still ships the secret to every visitor.
 *
 * The check is by NAME, never by value: a name qualifies when it carries a secret word (`SECRET`, `PRIVATE`,
 * `PASSWORD`, `TOKEN`, `CREDENTIAL`, or ends in `KEY` as `API_KEY` does) and is not public by design (`ANON`,
 * `PUBLISHABLE`, `PUBLIC_KEY`, `SITE_KEY`, `SEARCH_KEY`, `DSN`, `FIREBASE`, `MEASUREMENT`, `ANALYTICS`, `GTM`, or a
 * name that ends in `URL`, `ID`, `NAME`, ...). In an env file the value must also be set and not a placeholder, a
 * reference (`${OTHER}`), a flag or a number, and not a public-by-design token (Stripe `pk_`, Mapbox `pk.`, Google
 * web key `AIza`). The functions here are pure and return names and line numbers: a value is never returned, so no
 * message built from them can leak it.
 */
import { parseEnvEntries } from "./helpers/env-parser.js";
import { isNonSecretLiteral, isPlaceholder, tokenizeKey } from "./secret-values.js";
import { classifyCode, KIND_CODE } from "../utils/source-code-mask.js";
import { blankJsxText, mayContainJsx } from "../utils/jsx-text.js";

/** Prefixes that make a bundler expose a variable to browser code. */
export const PUBLIC_ENV_PREFIXES: readonly string[] = ["NEXT_PUBLIC_", "VITE_", "REACT_APP_", "EXPO_PUBLIC_", "GATSBY_", "PUBLIC_"];

/** Words that say a variable holds a secret. A name that ends in `KEY` qualifies too. */
const SECRET_WORDS: ReadonlySet<string> = new Set(["SECRET", "SECRETS", "PRIVATE", "PASSWORD", "PASSWD", "TOKEN", "TOKENS", "CREDENTIAL", "CREDENTIALS"]);

/** A name that ends in one of these words describes a location or a setting, not a secret (`..._TOKEN_URL`, `..._KEY_ID`). */
const NON_SECRET_LAST_WORDS: ReadonlySet<string> = new Set([
  "URL", "URI", "HOST", "HOSTNAME", "PORT", "PATH", "ENDPOINT", "ID", "NAME", "ENABLED", "DISABLED", "REQUIRED", "TTL", "TIMEOUT",
  "EXPIRES", "EXPIRY", "HEADER", "FIELD", "TYPE", "LENGTH", "MIN", "MAX", "ROUTE", "FILE", "DIR", "COOKIE", "PREFIX", "SUFFIX", "ALGORITHM",
]);

/** Words that make a name public by design wherever they appear: anonymous or publishable keys, DSNs, web config, analytics. */
const PUBLIC_BY_DESIGN_WORDS: ReadonlySet<string> = new Set(["ANON", "ANONYMOUS", "PUBLISHABLE", "DSN", "FIREBASE", "MEASUREMENT", "ANALYTICS", "GTM"]);

/** Two neighbouring words that make a name public by design: a public key, a captcha site key, a search-only key. */
const PUBLIC_BY_DESIGN_PAIRS: ReadonlyArray<readonly [string, string]> = [["PUBLIC", "KEY"], ["SITE", "KEY"], ["SEARCH", "KEY"]];

/** A value that is a reference to another variable (`${OTHER}`, `$OTHER`, `%OTHER%`), not a literal. */
const REFERENCE_VALUE = /^(?:\$\{[^}]*\}|\$[A-Za-z_]\w*|%[A-Za-z_]\w*%)$/;
/** Words that mark a sample value. */
const SAMPLE_VALUE = /example|dummy|fake|mock|sample|placeholder/i;
/** Public-by-design token formats: a Stripe-style `pk_...` key, a Mapbox public token `pk.`, a Google web API key `AIza...`. */
const PUBLIC_TOKEN_VALUE = /^(?:pk_|pk\.|AIza)/;
/** Shortest value that can be a credential; below it the value is a word such as `none` or `test`. */
const MIN_VALUE_LENGTH = 8;

/** One finding: the variable name and the 1-based line where it is set or read. The value is never kept. */
export interface PublicEnvSecret {
  name: string;
  line: number;
}

/**
 * The public prefix a variable name starts with.
 *
 * @param name - Variable name
 * @returns The prefix (`NEXT_PUBLIC_`), or `undefined` when the variable is not exposed to the browser
 */
export function publicEnvPrefix(name: string): string | undefined {
  return PUBLIC_ENV_PREFIXES.find((prefix) => name.startsWith(prefix));
}

/**
 * Whether a variable name says it holds a secret AND is exposed to the browser by its prefix, and is not public
 * by design.
 *
 * @param name - Variable name, e.g. `NEXT_PUBLIC_STRIPE_SECRET_KEY`
 * @returns `true` for `NEXT_PUBLIC_API_SECRET`, `VITE_ADMIN_PASSWORD`, `REACT_APP_AUTH_TOKEN`, `PUBLIC_GITHUB_TOKEN`;
 *   `false` for `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `VITE_RECAPTCHA_SITE_KEY`, `NEXT_PUBLIC_API_URL`, `API_SECRET`
 */
export function isPublicEnvSecretName(name: string): boolean {
  const prefix = publicEnvPrefix(name);
  if (prefix === undefined) return false;
  const words = tokenizeKey(name);
  const last = words[words.length - 1];
  if (last === undefined || NON_SECRET_LAST_WORDS.has(last)) return false;
  if (words.some((word) => PUBLIC_BY_DESIGN_WORDS.has(word))) return false;
  if (PUBLIC_BY_DESIGN_PAIRS.some(([first, second]) => words.some((word, index) => word === first && words[index + 1] === second))) return false;
  // The prefix's own words (`NEXT_PUBLIC_`) are not evidence: only what follows the prefix is.
  const rest = tokenizeKey(name.slice(prefix.length));
  return rest.some((word) => SECRET_WORDS.has(word)) || rest[rest.length - 1] === "KEY";
}

/**
 * Whether an env-file value is a real-looking, non-public value: set, not a placeholder or a reference, not a flag
 * or a number, not a public-by-design token.
 *
 * @param rawValue - The value as parsed from the file (quotes already removed)
 * @returns `true` when the value could be a credential
 */
export function looksLikeSetSecretValue(rawValue: string): boolean {
  const value = rawValue.trim();
  if (value.length < MIN_VALUE_LENGTH) return false;
  if (isPlaceholder(value) || REFERENCE_VALUE.test(value) || SAMPLE_VALUE.test(value) || isNonSecretLiteral(value)) return false;
  return !PUBLIC_TOKEN_VALUE.test(value);
}

/** Whether an env-file line assigns `key` (`KEY=...`, `export KEY = ...`). */
function declares(text: string, key: string): boolean {
  const body = text.trimStart().replace(/^export\s+/, "");
  return body.startsWith(key) && body.slice(key.length).trimStart().startsWith("=");
}

/**
 * Public-prefixed, secret-named variables that an env file sets to a real-looking value.
 *
 * @param content - The env file's text
 * @param isSuppressed - Tells whether a 1-based line carries an ignore marker and must be skipped
 * @returns One entry per variable (name and line), in file order; values are never returned
 */
export function publicEnvSecretsInEnvFile(content: string, isSuppressed: (line: number) => boolean = () => false): PublicEnvSecret[] {
  const lines = content.split(/\r?\n/);
  return parseEnvEntries(content).flatMap((entry) => {
    if (!isPublicEnvSecretName(entry.key) || !looksLikeSetSecretValue(entry.value)) return [];
    const index = lines.findIndex((text) => declares(text, entry.key));
    const line = index < 0 ? 1 : index + 1;
    return isSuppressed(line) ? [] : [{ name: entry.key, line }];
  });
}

/** `process.env.NAME`, `process.env["NAME"]`, `import.meta.env.NAME` and `import.meta.env['NAME']`. */
const ENV_READ = /(?:process\.env|import\.meta\.env)(?:\.([A-Za-z_][A-Za-z0-9_]*)|\[\s*["']([A-Za-z_][A-Za-z0-9_]*)["']\s*\])/g;

/**
 * Reads, in source code, of public-prefixed variables that are named like secrets. Text in comments, strings and
 * JSX text does not count.
 *
 * @param file - Project-relative path (decides whether JSX text is blanked)
 * @param content - The file's source text
 * @returns One entry per read: the variable name and the 1-based line
 */
export function publicEnvSecretReads(file: string, content: string): PublicEnvSecret[] {
  if (!content.includes("env")) return [];
  const scanned = mayContainJsx(file) ? blankJsxText(content) : content;
  const kinds = classifyCode(scanned);
  const reads: PublicEnvSecret[] = [];
  for (const match of scanned.matchAll(ENV_READ)) {
    const name = match[1] ?? match[2];
    if (name === undefined || kinds[match.index] !== KIND_CODE || !isPublicEnvSecretName(name)) continue;
    reads.push({ name, line: scanned.slice(0, match.index).split("\n").length });
  }
  return reads;
}
