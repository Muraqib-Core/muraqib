/**
 * Whole-value classification of `.env` and `package.json` entries: sensitive keys,
 * placeholders, entropy and URL credentials. Pure: no I/O, no globals.
 */
import { SECRET_VALUE_PATTERNS } from "./secret-formats.js";
import { isKnownExampleValue, isPlaceholderToken } from "../utils/known-example-values.js";
import { isLocalHostname } from "../utils/local-host.js";

const SENSITIVE_KEY_WORDS = new Set([
  "PASSWORD", "PASSWD", "SECRET", "SECRETS", "TOKEN", "TOKENS",
  "CREDENTIAL", "CREDENTIALS", "AUTH", "JWT", "APIKEY",
]);

const SENSITIVE_KEY_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["API", "KEY"], ["PRIVATE", "KEY"], ["ACCESS", "KEY"],
  ["ENCRYPTION", "KEY"], ["SIGNING", "KEY"],
];

const NON_SECRET_KEY_SUFFIXES = new Set([
  "URL", "URI", "HOST", "HOSTNAME", "PORT", "PATH", "FILE", "DIR",
  "LENGTH", "MIN", "MAX", "TTL", "TIMEOUT", "EXPIRES", "EXPIRY",
  "IN", "SECONDS", "MINUTES", "HOURS", "DAYS", "MS", "ENABLED",
  "DISABLED", "REQUIRED", "HEADER", "NAME", "FIELD", "ENDPOINT",
  "ROUTE", "TYPE", "ALGORITHM", "ISSUER", "AUDIENCE",
]);

const PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /^<.*>$/, /^\$\{.*\}$/, /^\{\{.*\}\}$/,
  /^(?:your|my)[-_ ].+/i, /^(?:change|replace)[-_ ]?me(?:[-_ ].*)?$/i,
  /^x{3,}$/i, /^\*{3,}$/, /^(?:example|placeholder|todo|tbd|null|undefined|none|redacted)$/i,
];

/** Passwords that appear in documentation and local setups rather than in production. */
const SAMPLE_CREDENTIALS = new Set([
  "password", "pass", "passwd", "secret", "changeme", "change-me", "123456", "12345678",
  "postgres", "root", "admin", "test", "example", "user", "username", "mysecret", "hunter2",
]);

/** Fill-in words used for application secrets in example projects (`NEXTAUTH_SECRET=supersecret`). */
const SAMPLE_SECRET_WORDS = new Set(["supersecret", "supersecretkey", "mysecretkey", "secretkey", "topsecret", "thisisasecret"]);

/**
 * A default password (`password`, `postgres`, `root`, ...) or one character repeated.
 *
 * @param password - Password text
 * @returns True when nobody would treat it as a real password
 */
export function isSamplePassword(password: string): boolean {
  const lower = password.toLowerCase();
  return SAMPLE_CREDENTIALS.has(lower) || /^(.)\1+$/.test(lower);
}

/**
 * A value that is a default password or a fill-in secret word, for judging example projects.
 *
 * @param value - Whole value
 * @returns True when the value is a sample word
 */
export function isSampleSecretValue(value: string): boolean {
  return isSamplePassword(value.trim()) || SAMPLE_SECRET_WORDS.has(value.trim().toLowerCase());
}

/** Percent-decodes a URL component; malformed escapes (`%ZZ`) leave the text as written instead of throwing. */
export function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

// ---------------------------------------------------------------------------
// Whole-value classification for env and package entries
// ---------------------------------------------------------------------------

/**
 * Tokenize key.
 *
 * @param key - Key
 * @returns Tokenize key result
 */
export function tokenizeKey(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word.toUpperCase());
}

/**
 * Is sensitive key.
 *
 * @param key - Key
 * @param muraqibKeys - Muraqib keys
 * @returns Is sensitive key result
 */
export function isSensitiveKey(key: string, muraqibKeys: ReadonlySet<string>): boolean {
  if (muraqibKeys.has(key.toUpperCase())) return true;

  const words = tokenizeKey(key);
  const last = words[words.length - 1];
  if (last !== undefined && NON_SECRET_KEY_SUFFIXES.has(last)) return false;

  if (words.some((word) => SENSITIVE_KEY_WORDS.has(word))) return true;
  for (let i = 0; i < words.length - 1; i++) {
    if (SENSITIVE_KEY_PAIRS.some(([a, b]) => words[i] === a && words[i + 1] === b)) return true;
  }
  return false;
}

/**
 * Is placeholder.
 *
 * @param value - Value
 * @returns Is placeholder result
 */
export function isPlaceholder(value: string): boolean {
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(value));
}

/**
 * Text that stands for a value filled in elsewhere: `$password`, `${pwd}`, `{{password}}`, `{password}`, `:password`,
 * `%s`, `%PASSWORD%`. A bare `$word` counts only when it is upper case or names a credential field, so a password
 * that merely starts with `$` stays reported.
 */
const VARIABLE_REFERENCES: readonly RegExp[] = [
  /^\$(?:\{[A-Za-z_][\w.]*\}|\([^()]*\)|\d)$/,
  /^\$[A-Z_][A-Z0-9_]*$/,
  /^\$_?[A-Za-z_]*(?:[Pp]ass(?:word|wd)?|[Pp]wd|[Ss]ecret|[Tt]oken|[Uu]ser(?:[Nn]ame)?)$/,
  /^\{\{?\s*[A-Za-z_][\w.]*\s*\}?\}$/,
  /^:[A-Za-z_]\w*$/,
  /^%(?:s|[A-Za-z_]\w*%|\([A-Za-z_]\w*\)s)$/,
];

/**
 * Whether a value is only a variable placeholder, as in `WHERE password = '$password'`.
 *
 * @param value - Whole value
 * @returns True when the value refers to something else and holds no credential
 */
export function isVariableReference(value: string): boolean {
  return VARIABLE_REFERENCES.some((pattern) => pattern.test(value));
}

/**
 * Is non secret literal.
 *
 * @param value - Value
 * @returns Is non secret literal result
 */
export function isNonSecretLiteral(value: string): boolean {
  return /^(?:true|false|yes|no|on|off)$/i.test(value) || /^\d+(?:\.\d+)?$/.test(value);
}

/**
 * Try parse url.
 *
 * @param value - Value
 * @returns Try parse url result
 */
export function tryParseUrl(value: string): URL | undefined {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return undefined;
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

/** A `${port}` interpolation makes a template URL unparsable; the port does not matter here. */
const INTERPOLATED_PORT = /:\$\{[^{}]*\}(?=[/?#]|$)/;

function hasSecretQueryParam(url: URL): boolean {
  for (const [name, value] of url.searchParams) {
    if (value !== "" && !isPlaceholder(value) && isSensitiveKey(name, new Set())) return true;
  }
  return false;
}

/** A URL on a loopback host whose password is missing, a placeholder, a default or the user name. */
function isLocalDefaultUrl(url: URL): boolean {
  if (!isLocalHostname(url.hostname) || hasSecretQueryParam(url)) return false;
  const password = safeDecode(url.password);
  return (
    password === "" || isPlaceholder(password) || isPlaceholderToken(password) || isSamplePassword(password) ||
    password.toLowerCase() === safeDecode(url.username).toLowerCase()
  );
}

/**
 * Whether a value is the connection string of a local development setup, such as
 * `postgresql://postgres:password@localhost:5432/db`: it grants access to nothing outside the developer's machine.
 *
 * @param value - Whole value, possibly holding `${...}` interpolations
 * @returns True for a loopback URL without a real credential, or an unfilled `YOUR_..._HERE` one
 */
export function isLocalDefaultCredentialUrl(value: string): boolean {
  // A SQLite path such as `file:./db.sqlite` has no host and no credential.
  if (/^file:[^?#@]*$/i.test(value)) return true;
  const url = tryParseUrl(value.replace(INTERPOLATED_PORT, ""));
  return url !== undefined && (isLocalDefaultUrl(url) || isUnfilledUrl(url));
}

/** A host such as `YOUR_MYSQL_URL_HERE` with no password: a slot to fill in, not a connection. */
function isUnfilledUrl(url: URL): boolean {
  return url.password === "" && /^your_\w+_here$/i.test(url.hostname) && !hasSecretQueryParam(url);
}

/**
 * Url carries secret.
 *
 * @param url - Url
 * @returns Url carries secret result
 */
export function urlCarriesSecret(url: URL): boolean {
  if (isLocalDefaultUrl(url)) return false;
  if (url.password !== "" && !isPlaceholder(safeDecode(url.password))) return true;
  return hasSecretQueryParam(url);
}

/**
 * Shannon entropy.
 *
 * @param value - Value
 * @returns Shannon entropy result
 */
export function shannonEntropy(value: string): number {
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / value.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

/**
 * Looks like high entropy secret.
 *
 * @param value - Value
 * @returns Looks like high entropy secret result
 */
export function looksLikeHighEntropySecret(value: string): boolean {
  if (value.length < 20 || /\s/.test(value)) return false;
  if (value.includes("://") || /^(?:[A-Za-z]:)?[\\/~.]/.test(value)) return false;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(value)).length;
  return classes >= 3 && shannonEntropy(value) >= 3.5;
}

/**
 * Matches secret pattern.
 *
 * @param value - Value
 * @returns Matches secret pattern result
 */
export function matchesSecretPattern(value: string): boolean {
  if (SECRET_VALUE_PATTERNS.some((pattern) => pattern.test(value))) return true;
  const url = tryParseUrl(value);
  return url !== undefined && urlCarriesSecret(url);
}

/**
 * Is exposed env value.
 *
 * @param key - Key
 * @param rawValue - Raw value
 * @param muraqibKeys - Muraqib keys
 * @returns Is exposed env value result
 */
export function isExposedEnvValue(key: string, rawValue: string, muraqibKeys: ReadonlySet<string>): boolean {
  const value = rawValue.trim();
  if (value === "" || isPlaceholder(value) || isKnownExampleValue(value)) return false;
  if (muraqibKeys.has(key.toUpperCase())) return true;
  if (matchesSecretPattern(value)) return true;
  if (tryParseUrl(value) !== undefined) return false;
  if (isNonSecretLiteral(value)) return false;
  if (isSensitiveKey(key, muraqibKeys)) return true;
  return looksLikeHighEntropySecret(value);
}

/**
 * Is exposed package value.
 *
 * @param key - Key
 * @param rawValue - Raw value
 * @returns Is exposed package value result
 */
export function isExposedPackageValue(key: string, rawValue: string): boolean {
  const value = rawValue.trim();
  if (value === "" || isPlaceholder(value) || isKnownExampleValue(value)) return false;
  if (matchesSecretPattern(value)) return true;
  if (tryParseUrl(value) !== undefined || isNonSecretLiteral(value)) return false;
  return isSensitiveKey(key, new Set());
}
