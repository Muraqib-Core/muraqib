export interface VariableMetadata {
  name: string;
  classification: string;
  hasCredentials: boolean;
  formatValid: boolean;
  length: number;
}

const SENSITIVE_KEY_PATTERN =
  /(key|secret|token|password|passwd|credential|private|auth|cert|access)/i;

/**
 * Is sensitive key.
 *
 * @param key - Key
 * @returns Is sensitive key result
 */
export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key);
}

const URL_AUTHORITY_PREFIX = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^@/\s]+)@/;

/**
 * JWT shape: `ey` + header, `.`, payload, optional further segments.
 * Segment classes are disjoint from the `.` separator and the tail class only
 * follows a single mandatory character, so matching is linear.
 */
const JWT_PATTERN = /^ey[A-Za-z0-9-_=]+\.[A-Za-z0-9-_=][A-Za-z0-9-_.+/=]*$/;

/**
 * Detects `scheme://user:pass@` without ambiguous quantifiers: the userinfo is
 * captured once (linear) and the `user:pass` colon is located with indexOf.
 */
function hasUrlCredentials(value: string): boolean {
  const userinfo = URL_AUTHORITY_PREFIX.exec(value)?.[1];
  if (userinfo === undefined) return false;
  const colon = userinfo.indexOf(":", 1);
  return colon !== -1 && colon <= userinfo.length - 2;
}

/**
 * Is sensitive value.
 *
 * @param value - Value
 * @returns Is sensitive value result
 */
export function isSensitiveValue(value: string): boolean {
  if (!value) return false;

  // URL with credentials (e.g. postgres://user:pass@host/db)
  if (hasUrlCredentials(value)) {
    return true;
  }

  // JWT pattern (ey...)
  if (JWT_PATTERN.test(value)) {
    return true;
  }

  // Private key markers
  if (value.includes("BEGIN PRIVATE KEY") || value.includes("BEGIN RSA PRIVATE KEY")) {
    return true;
  }

  return false;
}

/**
 * Redact value.
 *
 * @param key - Key
 * @param value - Value
 * @returns Redact value result
 */
export function redactValue(key: string, value: string): string {
  if (isSensitiveKey(key) || isSensitiveValue(value)) {
    return "[REDACTED]";
  }
  return value;
}

/**
 * Extract safe metadata.
 *
 * @param key - Key
 * @param value - Value
 * @returns Extract safe metadata result
 */
export function extractSafeMetadata(key: string, value: string): VariableMetadata {
  const hasCredentials = isSensitiveKey(key) || isSensitiveValue(value);
  let classification = "custom-string";
  let formatValid = true;

  if (key.endsWith("_URL") || key.endsWith("_URI")) {
    classification = "url";
    try {
      new URL(value);
    } catch {
      formatValid = false;
    }
  } else if (key.endsWith("_PORT") || key === "PORT") {
    classification = "port";
    const p = Number(value);
    formatValid = !isNaN(p) && p > 0 && p <= 65535;
  } else if (hasCredentials) {
    classification = "credential-secret";
  }

  return {
    name: key,
    classification,
    hasCredentials,
    formatValid,
    length: value.length,
  };
}

const REDACTION_PATTERNS: RegExp[] = [
  /[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^@/\s:]+:[^@/\s]+@/g,
  /\bey[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_.+/=-]*/g,
  /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /\bBasic\s+[A-Za-z0-9+/]{8,}={0,2}/gi,
  /\b(?:Buffer\.from|btoa)\(\s*(['"])[^'"\n:]*:[^'"\n]+\1/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  // `ADMIN_PASSWORD=...` and `STRIPE_SECRET_KEY=...`: an underscore before the word must not hide it (`\b` does not break at `_`).
  /(?<![A-Za-z0-9])(?:password|passwd|secret|token|api[_-]?key)(?:[_-]key)?\s*[=:]\s*\S+/gi,
];

/**
 * Strip secrets from free text before it is sent to an external AI provider.
 */
export function redactSecretsInText(text: string): string {
  return REDACTION_PATTERNS.reduce((acc, re) => acc.replace(re, "[REDACTED]"), text);
}
