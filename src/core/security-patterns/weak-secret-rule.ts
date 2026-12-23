/**
 * SEC_WEAK_SECRET: a weak or default JWT / session secret written in the code.
 *
 * Reported (the value is never put in the finding, only its length):
 * - the secret argument of `jwt.sign(...)` / `jwt.verify(...)` (and a bare `sign` / `verify` in a file that uses
 *   `jsonwebtoken`) when it is a string literal: `jwt.sign(user, "secret")`;
 * - a property, variable or assignment named like a signing secret (`secret`, `secretOrKey`, `jwtSecret`,
 *   `JWT_SECRET`, `sessionSecret`, `cookieSecret`, `accessTokenSecret`, ...) set to a literal:
 *   `session({ secret: "keyboard cat" })`, `JwtModule.register({ secret: "secretKey" })`;
 * - the same with an environment fallback: `process.env.JWT_SECRET || "supersecret"`, `?? "dev"`.
 *
 * A literal is weak when it is shorter than 32 characters, or is a well-known default or placeholder (`secret`,
 * `changeme`, `your-256-bit-secret`, `your-super-secret-key...`) whatever its length.
 *
 * Not reported: an empty string, a secret read from the environment with no fallback, a computed value
 * (`crypto.randomBytes(48).toString("hex")`), a long random-looking literal (that is `SecretGuard`'s hardcoded-secret
 * finding, not a weak-secret one), a template literal with `${}`, and text in comments and strings.
 */
import type { SourceView } from "./source-view.js";
import type { SecurityPatternFinding, SecurityRule } from "./types.js";

/** Secrets shorter than this are guessable. */
const MIN_SECRET_LENGTH = 32;

/** Well-known default secrets, lower-case with every non-alphanumeric character removed. */
const DEFAULT_SECRETS: ReadonlySet<string> = new Set([
  "secret", "secretkey", "mysecret", "mysecretkey", "supersecret", "supersecretkey", "topsecret", "thisisasecret", "jwtsecret",
  "jwtsecretkey", "jwtkey", "jwt", "keyboardcat", "password", "changeme", "changeit", "default", "development", "dev", "test",
  "your256bitsecret", "yoursecret", "yoursecretkey", "secret123", "abc123", "123456", "12345678", "qwerty", "express", "shhhhh",
]);

/** A value that is a placeholder to be replaced, whatever its length. */
const PLACEHOLDER = /^(?:your|change|replace|example|sample|insert|todo|placeholder|dummy|fake|donotuse|(?:my|super|jwt|top)?secret)/;

/** Names of signing secrets, lower-case with underscores and dashes removed. */
const SECRET_NAME = /^(?:secret|secretorkey|(?:jwt|session|cookie|auth|nextauth|token|signing|access|refresh|accesstoken|refreshtoken)secret(?:key)?|jwtkey|jwtprivatekey)$/;

/**
 * An optional `process.env.NAME ||` / `??` fallback (group `fallback`) followed by a plain string literal (group `text`).
 * No `${}`, no escapes and no line breaks, so the literal is a constant.
 */
const SECRET_VALUE = String.raw`(?<fallback>process\s*\.\s*env\s*(?:\.\s*[A-Za-z_$][\w$]*|\[[^\]\n]*\])\s*(?:\|\||\?\?)\s*)?(?<quote>["'\`])(?<text>[^"'\`\\\n$]*)\k<quote>`;

/** `name: <value>` or `name = <value>`, and nothing that continues the literal (`+`, `.`, `[`, `(`). */
const NAMED_SECRET = new RegExp(String.raw`(?<![\w$])(?<name>[A-Za-z_$][\w$]*)\s*(?::|(?<![=!<>])=(?!=))\s*${SECRET_VALUE}(?!\s*(?:\+|\.|\[|\())`, "g");

/** A secret as a quoted property name: `{ "secret": "keyboard cat" }`. */
const QUOTED_SECRET = new RegExp(String.raw`(?<key>["'])(?<name>[A-Za-z_$][\w$-]*)\k<key>\s*:\s*${SECRET_VALUE}(?!\s*(?:\+|\.|\[|\())`, "g");

/** `process.env.JWT_SECRET || "dev"`, whatever it is assigned to: group `name` is the environment variable. */
const ENV_FALLBACK = new RegExp(
  String.raw`(?<![\w$.])process\s*\.\s*env\s*(?:\.\s*|\[\s*["'])(?<name>[A-Za-z_$][\w$]*)(?:["']\s*\])?\s*(?:\|\||\?\?)\s*(?<quote>["'\`])(?<text>[^"'\`\\\n$]*)\k<quote>(?!\s*(?:\+|\.|\[|\())`,
  "g"
);

/** `jwt.sign(` / `jwt.verify(` / `jsonwebtoken.sign(`. */
const JWT_CALL = /(?<![\w$.])(?:jwt|jsonwebtoken|jsonWebToken)\s*\.\s*(?:sign|verify)\s*\(/g;
/** A bare `sign(` / `verify(`, only used in a file that imports `jsonwebtoken`. */
const BARE_JWT_CALL = /(?<![\w$.])(?:sign|verify)\s*\(/g;
const WHOLE_SECRET_VALUE = new RegExp(`^${SECRET_VALUE}$`);

/**
 * Whether a literal secret is weak.
 *
 * @param value - The literal's text
 * @returns `true` for a non-empty value that is short, a known default, or a placeholder
 */
export function isWeakSecretValue(value: string): boolean {
  if (value.trim() === "") return false;
  if (value.length < MIN_SECRET_LENGTH) return true;
  const normalized = value.toLowerCase().replace(/[^a-z0-9]/g, "");
  return DEFAULT_SECRETS.has(normalized) || PLACEHOLDER.test(normalized);
}

function describeSecret(fallback: string | undefined, length: number): string {
  return fallback === undefined ? `a literal secret of ${length} characters` : `a literal fallback of ${length} characters for an environment variable`;
}

function fromJwtCalls(view: SourceView, pattern: RegExp, found: SecurityPatternFinding[]): void {
  for (const match of view.source.matchAll(pattern)) {
    if (!view.isCode(match.index)) continue;
    const args = view.callArguments(match.index + match[0].length - 1);
    const secret = args?.[1];
    if (secret === undefined) continue;
    const value = WHOLE_SECRET_VALUE.exec(view.source.slice(secret.start, secret.end).trim());
    const text = value?.groups?.["text"] ?? "";
    if (value === null || !isWeakSecretValue(text)) continue;
    found.push({ code: "SEC_WEAK_SECRET", line: view.lineAt(match.index), detail: describeSecret(value.groups?.["fallback"], text.length) });
  }
}

function fromNames(view: SourceView, found: SecurityPatternFinding[]): void {
  const report = (match: RegExpExecArray, fallback: string | undefined): void => {
    const name = (match.groups?.["name"] ?? "").toLowerCase().replace(/[_-]/g, "");
    const value = match.groups?.["text"] ?? "";
    if (!SECRET_NAME.test(name) || !isWeakSecretValue(value)) return;
    found.push({ code: "SEC_WEAK_SECRET", line: view.lineAt(match.index), detail: describeSecret(fallback, value.length) });
  };
  for (const match of view.source.matchAll(NAMED_SECRET)) if (view.isCode(match.index)) report(match, match.groups?.["fallback"]);
  for (const match of view.source.matchAll(QUOTED_SECRET)) {
    // The name is a string, so the check is that it is a property of an object in code.
    const before = view.previousSignificant(match.index);
    if (before !== undefined && view.isCode(before) && "{,".includes(view.source.charAt(before))) report(match, match.groups?.["fallback"]);
  }
  for (const match of view.source.matchAll(ENV_FALLBACK)) if (view.isCode(match.index)) report(match, "environment");
}

/** Reports weak or default signing secrets written in the code. */
export const weakSecretRule: SecurityRule = (view) => {
  const found: SecurityPatternFinding[] = [];
  fromJwtCalls(view, JWT_CALL, found);
  if (view.source.includes("jsonwebtoken")) fromJwtCalls(view, BARE_JWT_CALL, found);
  fromNames(view, found);
  return found;
};
