/**
 * SecurityPatternsGuard - insecure code patterns that AI assistants (and people in a hurry) commonly write in
 * Node, TypeScript, JavaScript and React projects.
 *
 * It reads `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.mts` and `.cts` files (never tests, fixtures, examples,
 * `integration/` or `scripts/` folders, `test-environment*` files, generated or minified files, build output, or a
 * `.js` file that has a TypeScript source of the same name next to it, or a file over 200,000 characters, which is
 * vendored or bundled code) and reports, always as a `warning`:
 * - `SEC_TLS_DISABLED`: TLS certificate verification turned off (`rejectUnauthorized: false`,
 *   `NODE_TLS_REJECT_UNAUTHORIZED = "0"`), unless it sits behind an explicit opt-in or development-only condition.
 * - `SEC_WEAK_SECRET`: a weak or default JWT / session secret written in the code, or as the fallback of an
 *   environment variable (`process.env.JWT_SECRET || "secret"`).
 * - `SEC_EVAL_INPUT`: `eval` of request input.
 * - `SEC_EXEC_INPUT`: `exec`, `execSync` or a shell `spawn` whose command is built from request input.
 * - `SEC_SQL_CONCAT`: SQL built from request input by concatenation or interpolation and passed to `query`,
 *   `execute`, `raw`, `$queryRawUnsafe` or `$executeRawUnsafe`.
 *
 * What it deliberately does NOT do: it is a lexical check on source text, not a taint tracker or a type checker,
 * so a value that reaches a sink through a function parameter, a function call or another file is not followed. See the README's
 * "Known limits" for the list of what is not detected.
 *
 * Suppress a finding with `muraqib-ignore-security` on its line or on the line above, or list the file in
 * `.muraqibignore`. Every finding is a warning; skip the whole guard with `--skip-modules security-patterns-guard`.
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
const RULE_TEXT: Readonly<Record<SecurityPatternCode, { title: string; what: string; fix: string }>> = {
  SEC_TLS_DISABLED: {
    title: "TLS certificate verification disabled",
    what: "turns off TLS certificate verification, so any server (or anyone in the middle) is accepted",
    fix: `Keep verification on. For a private or self-signed certificate pass its CA (\`ca: fs.readFileSync(...)\`) or set NODE_EXTRA_CA_CERTS. If it is a deliberate local-development choice, put it behind an explicit opt-in flag, or add \`${SECURITY_MARKER}\` to the line.`,
  },
  SEC_WEAK_SECRET: {
    title: "Weak or default signing secret",
    what: "signs tokens or sessions with a weak or default secret that is written in the code",
    fix: `Read the secret from the environment with no fallback (fail at startup when it is missing) and use a random value of at least 32 characters, for example \`openssl rand -base64 48\`. Rotate it if it was ever deployed. Add \`${SECURITY_MARKER}\` to the line to keep it as is.`,
  },
  SEC_EVAL_INPUT: {
    title: "eval of request input",
    what: "passes request input to eval, which runs it as code",
    fix: `Never evaluate request input. Parse data with JSON.parse or a validated schema, and use an allow-list of operations instead of code. Add \`${SECURITY_MARKER}\` to the line to keep it as is.`,
  },
  SEC_EXEC_INPUT: {
    title: "Shell command built from request input",
    what: "builds a shell command from request input, so the caller can run other commands",
    fix: `Use execFile or spawn with an argument array and no shell, and validate the input against an allow-list. Add \`${SECURITY_MARKER}\` to the line to keep it as is.`,
  },
  SEC_SQL_CONCAT: {
    title: "SQL built by string concatenation",
    what: "builds a SQL statement from request input by concatenation or interpolation, which allows SQL injection",
    fix: `Pass values as parameters (\`$1\` or \`?\` placeholders and a values array) or use a tagged template such as sql\`...\`; pick table and column names from an allow-list. Add \`${SECURITY_MARKER}\` to the line to keep it as is.`,
  },
};

/** What a rule hands over to the report: the source line is the only place the pattern is shown. */
function messageFor(code: SecurityPatternCode, file: string, line: number, detail: string): string {
  return `${file}:${line} ${RULE_TEXT[code].what} (${detail})`;
}

/**
 * Guard that reports insecure code patterns in a project's JavaScript and TypeScript source: disabled TLS
 * verification, weak or default signing secrets, and `eval`, shell commands and SQL built from request input.
 * Severity levels used: warning.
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
   * @returns One warning per insecure pattern, or an ok result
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
          this.createIssue(finding.code, "warning", text.title, messageFor(finding.code, relative, finding.line, finding.detail), { file: relative, line: finding.line }, text.fix, ["security", "patterns"])
        );
      }
    }
    return issues.length === 0 ? this.ok("No insecure code patterns found") : this.issues(issues, `${issues.length} insecure code pattern(s)`);
  }
}
