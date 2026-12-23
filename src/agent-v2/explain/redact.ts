import { findSecrets } from "../../core/secret-detector.js";

const REDACTED = "[REDACTED]";

/** SendGrid keys and webhook URLs (the URL itself is the credential). Also checked by {@link containsSecret}. */
const WEBHOOKS_AND_SENDGRID: readonly RegExp[] = [
  /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
  /\bhttps:\/\/hooks\.slack(?:-gov)?\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9/_-]+/g,
  /\bhttps:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+/g,
];

/** Patterns for credential formats; every match is replaced before anything leaves the machine. */
const SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
  /\b(?:sk_live|pk_live)_[A-Za-z0-9]{10,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{12,}/g,
  /\bxox[baprs]-[A-Za-z0-9-]{8,}/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bAIza[0-9A-Za-z_-]{20,}/g,
  ...WEBHOOKS_AND_SENDGRID,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
  /\b[a-zA-Z][a-zA-Z0-9+.-]{0,31}:\/\/[^\s/@:]+:[^\s/@]+@/g,
  /\bBearer\s+[A-Za-z0-9\-._~+/]{8,}=*/gi,
  /\bBasic\s+[A-Za-z0-9+/]{8,}={0,2}/gi,
  /\b(?:Buffer\.from|btoa)\(\s*(['"])[^'"\n:]*:[^'"\n]+\1/g,
  // The audit's own masked preview of a value (`sk******678`): it still shows the first and last characters.
  /[A-Za-z0-9]{0,4}\*{6,}[A-Za-z0-9]{0,6}/g,
];

/** A name that says its value is a credential: `dbPassword`, `API_KEY`, `"password"`. */
const SECRET_NAME = String.raw`\b[A-Za-z0-9_]*(?:key|secret|token|password|passwd|pwd|credential)[A-Za-z0-9_]*`;
/** A TypeScript type annotation between a name and its value: `: string`, `?: Record<string, string>`, `: A | B`. */
const ANNOTATION = String.raw`(?:\??:\s*[A-Za-z_$][\w$.]*(?:<[^<>=\n]*>)?(?:\[\])?(?:\s*\|\s*[\w$.]+)*\s*(?==))?`;

/**
 * A quoted value given to a credential name: `x = "v"`, `"x": "v"`, `x: string = "v"`, `x === "v"`,
 * `x = process.env.X || "v"`.
 */
const QUOTED_ASSIGNMENT = new RegExp(
  "(" + SECRET_NAME + String.raw`["']?\]?\s*` + ANNOTATION + String.raw`(?:[!=]==?|\+?=|:)\s*(?:[\w$.?\[\]]+\s*(?:\|\||\?\?)\s*)?` + ")" + "([\"'`])" + String.raw`(?:\\.|(?!\2)[^\\\n]){4,}\2`,
  "gi"
);

/** `NAME_KEY=value` without quotes (env files, command output). A lone type name (`password: string`) is not a value. */
const BARE_ASSIGNMENT = new RegExp(
  "(" + SECRET_NAME + String.raw`\s*[:=]\s*)(?!(?:string|number|boolean|unknown|undefined|object)(?:\[\])?(?:[\s,;)|=}>]|$))` + String.raw`[^\s"',;]{6,}`,
  "gi"
);

/** A call that takes credentials by position: `login("admin", "hunter2")`. */
const CREDENTIAL_CALL = /((?:login|signin|authenticate|password|credential)[\w$]{0,40}\s*\()([^()\n]*)(?=\))/gi;
const STRING_ARGUMENT = /(["'`])(?:\\.|(?!\1)[^\\\n]){4,}\1/g;

/**
 * A quoted value that looks like a password wherever it stands (8 or more characters without spaces, with lower case,
 * upper case, a digit and a symbol that paths and identifiers do not use). URLs and templates with `${` are left alone.
 */
const PASSWORD_LIKE = /(["'`])(?=[^"'`\s]*[a-z])(?=[^"'`\s]*[A-Z])(?=[^"'`\s]*\d)(?=[^"'`\s]*[!@#$%^&*=+~?|])(?![^"'`\s]*(?::\/\/|\$\{))[^"'`\s]{8,}\1/g;

/**
 * Replaces anything that looks like a credential with `[REDACTED]`.
 *
 * @param text - Text about to be sent to an external service or written to a log
 * @param extraSecrets - Exact values that must never appear (for example the API key itself)
 * @returns The text with every secret removed
 */
export function redactText(text: string, extraSecrets: readonly string[] = []): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, REDACTED);
  out = out.replace(QUOTED_ASSIGNMENT, `$1${REDACTED}`);
  out = out.replace(BARE_ASSIGNMENT, `$1${REDACTED}`);
  out = out.replace(CREDENTIAL_CALL, (_all, call: string, args: string) => call + args.replace(STRING_ARGUMENT, REDACTED));
  out = out.replace(PASSWORD_LIKE, `$1${REDACTED}$1`);
  for (const secret of extraSecrets) {
    if (secret.length >= 4) out = out.split(secret).join(REDACTED);
  }
  return out;
}

/**
 * Last line of defence: true when the final prompt still contains something the v1 secret
 * detector recognises. The caller must then skip the network call entirely.
 */
export function containsSecret(text: string): boolean {
  if (WEBHOOKS_AND_SENDGRID.some((pattern) => text.search(pattern) !== -1)) return true;
  return findSecrets(text, { includeHeuristics: false, ignorePlaceholders: false }).length > 0;
}
