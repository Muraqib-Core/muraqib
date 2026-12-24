/**
 * SecurityPatternsGuard - insecure code patterns that AI assistants (and people in a hurry) commonly write in
 * Node, TypeScript, JavaScript and React projects.
 *
 * It reads `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.mts` and `.cts` files (never tests, fixtures, examples,
 * `integration/` or `scripts/` folders, `test-environment*` files, generated or minified files, build output, or a
 * `.js` file that has a TypeScript source of the same name next to it, or a file over 200,000 characters, which is
 * vendored or bundled code) and reports, as an `error` when request input runs as code or becomes part of a query
 * (`SEC_EVAL_INPUT`, `SEC_EXEC_INPUT`, `SEC_SQL_CONCAT`, `SEC_NOSQL_INJECTION`) and as a `warning` otherwise:
 * - `SEC_TLS_DISABLED`: TLS certificate verification turned off (`rejectUnauthorized: false`,
 *   `NODE_TLS_REJECT_UNAUTHORIZED = "0"`), unless it sits behind an explicit opt-in or development-only condition.
 * - `SEC_WEAK_SECRET`: a weak or default JWT / session secret written in the code, or as the fallback of an
 *   environment variable (`process.env.JWT_SECRET || "secret"`).
 * - `SEC_EVAL_INPUT`: `eval` of request input.
 * - `SEC_EXEC_INPUT`: `exec`, `execSync` or a shell `spawn` whose command is built from request input.
 * - `SEC_SQL_CONCAT`: SQL built from request input by concatenation or interpolation and passed to `query`,
 *   `execute`, `raw`, `$queryRawUnsafe` or `$executeRawUnsafe`.
 * - `SEC_NOSQL_INJECTION` / `SEC_NOSQL_OPERATOR`: request input in a MongoDB `$where`, or a body value as a filter.
 * - `SEC_SSRF` / `SEC_OPEN_REDIRECT`: the caller chooses the URL the server requests or redirects to.
 * - `SEC_XSS`: request input in an HTML response, Angular's sanitizer bypassed, or template escaping turned off.
 * - `SEC_WEAK_HASH`: a password hashed with MD5 or SHA-1.
 * - `SEC_PLAINTEXT_PASSWORD`: a password compared or stored as text.
 * - `SEC_SESSION_COOKIE`: an `express-session` cookie without `secure` or `maxAge`, or with `httpOnly: false`.
 *
 * What it deliberately does NOT do: it is a lexical check on source text, not a taint tracker or a type checker,
 * so a value that reaches a sink through a function parameter, a function call or another file is not followed. See the README's
 * "Known limits" for the list of what is not detected.
 *
 * Suppress a finding with `muraqib-ignore-security` on its line or on the line above, or list the file in
 * `.muraqibignore`. Skip the whole guard with `--skip-modules security-patterns-guard`.
 * A finding never contains a secret value, a query or a command: only a rule description and a length.
 */
import { scanProjectFiles } from "../utils/file-scanner.js";
import { extensionsToScan, ruleAppliesTo } from "../utils/rule-extensions.js";
import { loadIgnoreMatcher, SECURITY_MARKER, toPosixPath } from "../utils/muraqib-ignore.js";
import { BaseGuard } from "./base-guard.js";
import { findSecurityPatterns } from "./security-patterns/find-patterns.js";
import { hasTypeScriptTwin, isSecurityScanExcluded, MAX_SCANNED_CHARACTERS, SECURITY_PATTERN_EXTENSIONS } from "./security-patterns/scan-paths.js";
import type { SecurityPatternCode } from "./security-patterns/types.js";
import type { AuditContext, AuditIssue, AuditResult } from "./types.js";

/** What the report says for each rule. */
const RULE_TEXT: Readonly<Record<SecurityPatternCode, { severity: "error" | "warning"; title: string; what: string; fix: string }>> = {
  SEC_TLS_DISABLED: {
    severity: "warning",
    title: "TLS certificate verification disabled",
    what: "turns off TLS certificate verification, so any server (or anyone in the middle) is accepted",
    fix: `Keep verification on. For a private or self-signed certificate pass its CA (\`ca: fs.readFileSync(...)\`) or set NODE_EXTRA_CA_CERTS. If it is a deliberate local-development choice, put it behind an explicit opt-in flag, or add \`${SECURITY_MARKER}\` to the line.`,
  },
  SEC_WEAK_SECRET: {
    severity: "warning",
    title: "Weak or default signing secret",
    what: "signs tokens or sessions with a weak or default secret that is written in the code",
    fix: `Read the secret from the environment with no fallback (fail at startup when it is missing) and use a random value of at least 32 characters, for example \`openssl rand -base64 48\`. Rotate it if it was ever deployed. Add \`${SECURITY_MARKER}\` to the line to keep it as is.`,
  },
  SEC_EVAL_INPUT: {
    severity: "error",
    title: "eval of request input",
    what: "passes request input to eval, which runs it as code",
    fix: `Never evaluate request input. Parse data with JSON.parse or a validated schema, and use an allow-list of operations instead of code. Add \`${SECURITY_MARKER}\` to the line to keep it as is.`,
  },
  SEC_EXEC_INPUT: {
    severity: "error",
    title: "Shell command built from request input",
    what: "builds a shell command from request input, so the caller can run other commands",
    fix: `Use execFile or spawn with an argument array and no shell, and validate the input against an allow-list. Add \`${SECURITY_MARKER}\` to the line to keep it as is.`,
  },
  SEC_SQL_CONCAT: {
    severity: "error",
    title: "SQL built by string concatenation",
    what: "builds a SQL statement from request input by concatenation or interpolation, which allows SQL injection",
    fix: `Pass values as parameters (\`$1\` or \`?\` placeholders and a values array) or use a tagged template such as sql\`...\`; pick table and column names from an allow-list. Add \`${SECURITY_MARKER}\` to the line to keep it as is.`,
  },
  SEC_NOSQL_INJECTION: {
    severity: "error",
    title: "NoSQL injection through $where",
    what: "builds a $where expression from input, which the database runs as JavaScript",
    fix: `Drop $where and compare fields with a normal filter after checking the value is a string or a number. Add \`${SECURITY_MARKER}\` to the line to keep it as is.`,
  },
  SEC_NOSQL_OPERATOR: {
    severity: "warning",
    title: "Request body used as a query filter value",
    what: "lets the caller send an operator object such as {\"$ne\": null} instead of a value",
    fix: `Check the type first (\`typeof value === "string"\`) or validate the body with a schema. Add \`${SECURITY_MARKER}\` to the line to keep it as is.`,
  },
  SEC_SSRF: {
    severity: "warning",
    title: "Server requests a URL the caller chooses",
    what: "sends a request to a URL taken from the request, which can reach internal services",
    fix: `Allow only known hosts, and reject private and loopback addresses. Add \`${SECURITY_MARKER}\` to the line to keep it as is.`,
  },
  SEC_OPEN_REDIRECT: {
    severity: "warning",
    title: "Redirect to a URL the caller chooses",
    what: "redirects to a URL taken from the request, which helps phishing",
    fix: `Redirect only to relative paths or to an exact allow-list of URLs. Add \`${SECURITY_MARKER}\` to the line to keep it as is.`,
  },
  SEC_XSS: {
    severity: "warning",
    title: "Possible cross-site scripting",
    what: "can put a script into the page",
    fix: `Let the framework escape the value, or sanitize the HTML before trusting it. Add \`${SECURITY_MARKER}\` to the line to keep it as is.`,
  },
  SEC_WEAK_HASH: {
    severity: "warning",
    title: "Password hashed with a fast, broken hash",
    what: "hashes a password with MD5 or SHA-1, which can be cracked quickly",
    fix: `Use bcrypt, scrypt or argon2. Add \`${SECURITY_MARKER}\` to the line to keep it as is.`,
  },
  SEC_PLAINTEXT_PASSWORD: {
    severity: "warning",
    title: "Password handled as plain text",
    what: "compares or stores a password without hashing it",
    fix: `Store a bcrypt, argon2 or scrypt hash and check it with the library's compare function. Add \`${SECURITY_MARKER}\` to the line to keep it as is.`,
  },
  SEC_SESSION_COOKIE: {
    severity: "warning",
    title: "Unsafe session cookie settings",
    what: "sets up a session cookie that is easier to steal or lives too long",
    fix: `Set \`cookie: { httpOnly: true, secure: true, sameSite: "lax", maxAge: ... }\` (behind a proxy also \`app.set("trust proxy", 1)\`). Add \`${SECURITY_MARKER}\` to the line to keep it as is.`,
  },
};

/** What a rule hands over to the report: the source line is the only place the pattern is shown. */
function messageFor(code: SecurityPatternCode, file: string, line: number, detail: string): string {
  return `${file}:${line} ${RULE_TEXT[code].what} (${detail})`;
}

/**
 * Guard that reports insecure code patterns in a project's JavaScript and TypeScript source: disabled TLS
 * verification, weak or default signing secrets, and `eval`, shell commands and SQL built from request input.
 * Severity levels used: error, warning.
 */
export class SecurityPatternsGuard extends BaseGuard {
  private readonly projectRoot: string;

  /**
   * @param projectRoot - Project root to scan
   * @param context - Optional audit context
   */
  constructor(projectRoot: string, context?: AuditContext) {
    super("security-patterns-guard", context);
    this.projectRoot = projectRoot;
  }

  /**
   * Scans the project's source files (tests, fixtures, examples, `integration/`, `scripts/`, generated files and
   * files in `.muraqibignore` excluded).
   *
   * @returns One finding per insecure pattern, or an ok result
   */
  async execute(): Promise<AuditResult> {
    const files = scanProjectFiles(this.projectRoot, extensionsToScan([SECURITY_PATTERN_EXTENSIONS]), { includeTests: false });
    files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
    const known = new Set(files.map((file) => toPosixPath(file.relativePath)));
    const isIgnored = loadIgnoreMatcher(this.projectRoot);
    const issues: AuditIssue[] = [];
    for (const file of files) {
      const relative = toPosixPath(file.relativePath);
      if (!ruleAppliesTo(SECURITY_PATTERN_EXTENSIONS, relative) || isSecurityScanExcluded(relative)) continue;
      if (file.content.length > MAX_SCANNED_CHARACTERS || isIgnored?.(relative) === true || hasTypeScriptTwin(relative, known)) continue;
      for (const finding of findSecurityPatterns(file.content, relative)) {
        const text = RULE_TEXT[finding.code];
        issues.push(
          this.createIssue(finding.code, text.severity, text.title, messageFor(finding.code, relative, finding.line, finding.detail), { file: relative, line: finding.line }, text.fix, ["security", "patterns"])
        );
      }
    }
    return issues.length === 0 ? this.ok("No insecure code patterns found") : this.issues(issues, `${issues.length} insecure code pattern(s)`);
  }
}
