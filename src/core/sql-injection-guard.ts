/**
 * SqlInjectionGuard - follows request input through the functions of a file until it reaches SQL text.
 *
 * Unlike `SEC_SQL_CONCAT` of `security-patterns-guard`, which reads the text of one call, this guard parses the file
 * and tracks values through variables, branches, loops, arrays and destructuring, so it sees a query that is built
 * first and run later, and it knows when a check (an allow-list, a number conversion, an anchored regular expression)
 * makes a value safe. Calls to functions declared in the same file are followed through function summaries, so a
 * controller that passes input to a repository method is reported at the repository's SQL call, with the call chain.
 * Both can report the same line.
 *
 * It is opt-in while its accuracy is being measured: it runs when it is selected by name
 * (`--modules sql-injection-guard`) and is not part of a default audit.
 *
 * Suppress a finding with `muraqib-ignore-security` on its line or on the line above, or list the file in
 * `.muraqibignore`. A finding never contains the query or a value, only names from the source.
 */
import { scanProjectFiles } from "../utils/file-scanner.js";
import { loadIgnoreMatcher, SECURITY_MARKER, toPosixPath } from "../utils/muraqib-ignore.js";
import { BaseGuard } from "./base-guard.js";
import { hasTypeScriptTwin, isSecurityScanExcluded, MAX_SCANNED_CHARACTERS, SECURITY_PATTERN_EXTENSIONS } from "./security-patterns/scan-paths.js";
import { analyzeSqlInjection, isWorthAnalysing } from "./sql-injection/analyzer.js";
import { SQL_INJECTION_CODE, type SqlInjectionFinding } from "./sql-injection/types.js";
import type { AuditContext, AuditIssue, AuditResult } from "./types.js";

/** Module name of {@link SqlInjectionGuard}. */
export const SQL_INJECTION_MODULE = "sql-injection-guard";

const TITLE = "Request input reaches a SQL statement";
const FIX = `Pass values as bound parameters (\`$1\` or \`?\` placeholders with a values array, or a tagged template such as sql\`...\`). A table or column name cannot be a parameter: pick it from a fixed allow-list. Add \`${SECURITY_MARKER}\` to the line to keep it as is.`;

/** One sentence that retraces the path from the request to the SQL call: names and lines only, never the query. */
function describe(file: string, finding: SqlInjectionFinding): string {
  const via = finding.via.length === 0 ? "" : ` through ${finding.via.map((name) => `\`${name}\``).join(", ")}`;
  const chain = finding.chain === undefined || finding.chain.length === 0 ? "" : `; call chain: ${finding.chain.map((step) => `\`${step.name}()\` (line ${step.line})`).join(" -> ")}`;
  const unfollowed = finding.through === undefined ? "" : `; \`${finding.through}()\` on the way was not analysed`;
  return `${file}:${finding.line} request input from \`${finding.source}\` (line ${finding.sourceLine}) becomes part of the SQL text of \`${finding.sink}()\`${via}${chain}${unfollowed}`;
}

/** Whether the finding's line, or the line above it, carries the suppression marker. */
function isSuppressed(lines: readonly string[], line: number): boolean {
  return [lines[line - 1], lines[line - 2]].some((text) => text?.includes(SECURITY_MARKER) === true);
}

/**
 * Guard that follows request input to SQL text with data-flow analysis inside each function and through calls to
 * functions of the same file (SQL injection, CWE-89).
 * Severity levels used: warning.
 */
export class SqlInjectionGuard extends BaseGuard {
  private readonly projectRoot: string;

  /**
   * @param projectRoot - Project root to scan
   * @param context - Optional audit context
   */
  constructor(projectRoot: string, context?: AuditContext) {
    super(SQL_INJECTION_MODULE, context);
    this.projectRoot = projectRoot;
  }

  /**
   * Analyses the project's JavaScript and TypeScript source: the same files `security-patterns-guard` reads (tests,
   * fixtures, examples, `scripts/`, generated files and files in `.muraqibignore` excluded).
   *
   * @returns One warning per SQL call that request input can change, or an ok result. The message says how many files
   *   were too complex to analyse to the end.
   */
  async execute(): Promise<AuditResult> {
    const files = this.sourceFiles();
    const issues: AuditIssue[] = [];
    let incomplete = 0;
    if (files.length > 0) {
      // Loaded only when a file needs it: the compiler takes about 0.2 s and 50 MB.
      const { default: compiler } = await import("typescript");
      for (const { relativePath, content } of files) {
        const { findings, complete } = analyzeSqlInjection(compiler, content, relativePath);
        if (!complete) incomplete++;
        const lines = content.split("\n");
        for (const finding of findings) if (!isSuppressed(lines, finding.line)) issues.push(this.toIssue(relativePath, finding));
      }
    }
    const note = incomplete === 0 ? "" : ` (${incomplete} file(s) too complex to analyse completely)`;
    return issues.length === 0 ? this.ok(`No request input found in SQL text${note}`) : this.issues(issues, `${issues.length} SQL statement(s) built from request input${note}`);
  }

  private toIssue(file: string, finding: SqlInjectionFinding): AuditIssue {
    return this.createIssue(SQL_INJECTION_CODE, "warning", TITLE, describe(file, finding), { file, line: finding.line }, FIX, ["security", "sql-injection"]);
  }

  /** The files that can hold a finding, in path order. */
  private sourceFiles(): Array<{ relativePath: string; content: string }> {
    const files = scanProjectFiles(this.projectRoot, [...SECURITY_PATTERN_EXTENSIONS], { includeTests: false }).map(({ relativePath, content }) => ({ relativePath: toPosixPath(relativePath), content }));
    const known = new Set(files.map((file) => file.relativePath));
    const isIgnored = loadIgnoreMatcher(this.projectRoot);
    return files
      .filter(({ relativePath, content }) => {
        if (isSecurityScanExcluded(relativePath) || isIgnored?.(relativePath) === true || hasTypeScriptTwin(relativePath, known)) return false;
        return content.length <= MAX_SCANNED_CHARACTERS && isWorthAnalysing(content);
      })
      .sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  }
}
