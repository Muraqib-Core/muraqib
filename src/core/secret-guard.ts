/**
 * SecretGuard - finds hardcoded secrets in a set of added lines.
 *
 * Unlike the other guards it does not walk the project: callers hand it the lines to inspect
 * (the git pre-commit hook passes the lines added in the staged diff), so only new content is
 * judged and a secret that was committed long ago never blocks an unrelated change.
 *
 * Severity levels:
 * - `critical`: almost certainly a real credential (live API token, private key, exposed `.env` value);
 *   these block a commit.
 * - `warning`: ambiguous or public-by-design (publishable keys, JWTs, `password = "..."`, a secret-named
 *   key such as `apiKey: "..."` holding a random-looking value, a Bearer token not tied to a known
 *   format, an HTTP Basic credential (`Basic <base64>` that decodes to `user:password`, `Buffer.from("u:p")`,
 *   `btoa("u:p")`) and a URL with a password (`scheme://user:password@host`)); reported but never blocking.
 *
 * A line containing `muraqib-ignore-secret` is skipped, so a false positive can be acknowledged
 * in the code that triggers it.
 *
 * Two scopes share one detector:
 * - added-lines scope (`targets`): the git pre-commit hook; unchanged behaviour.
 * - project scope (`project`, see {@link SecretGuard.forProject}): walks the TypeScript and JavaScript source
 *   (`.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs`) of a project for `muraqib audit`. Tests (`tests/`, `*.test.*`, `*.spec.*`) are scanned like any file but
 *   follow the non-production rules: a weak match there is skipped and a strong one is a `warning`, never
 *   `critical`. Public certificates and PII matches are skipped, and a weak (warning) match on a
 *   comment-only line is reported as nothing, since a doc comment such as `password = "..."` is an
 *   example, not a credential.
 */
import path from "path";
import { BaseGuard } from "./base-guard.js";
import { ENV_FILE_PATTERN, ENV_TEMPLATE_PATTERN, parseEnvEntries } from "./helpers/env-parser.js";
import { findSecrets, isExposedEnvValue } from "./secret-detector.js";
import type { SecretMatch } from "./secret-detector.js";
import type { AuditContext, AuditIssue, AuditResult } from "./types.js";
import { scanProjectFiles } from "../utils/file-scanner.js";
import { blankMarkedLines } from "../utils/muraqib-ignore.js";
import { isNonProductionPath, isTestPath } from "../utils/non-production-path.js";
import { blankJsxText, mayContainJsx } from "../utils/jsx-text.js";
import { commentOnlyLines } from "../utils/source-code-mask.js";

/** One added line of a file, with its 1-based line number in the new version. */
export interface ScannedLine {
  line: number;
  text: string;
}

/** The added lines of one file. */
export interface SecretScanTarget {
  /** Path relative to the repository root, using `/`. */
  file: string;
  lines: readonly ScannedLine[];
}

/** Settings of the project scope of {@link SecretGuard}. */
export interface ProjectSecretScope {
  /** Project root to walk. */
  projectRoot: string;
  /** Source extensions to scan, without the dot (default: `ts`, `tsx`, `mts`, `cts`, `js`, `jsx`, `mjs` and `cjs`). */
  extensions?: readonly string[];
  /** Scan spec files and the `tests/` folder too, under the non-production rules (default true; pass false to leave them out). */
  includeTests?: boolean;
  /** Match types that are never reported (default `pii` and `certificate`). */
  ignoredTypes?: readonly string[];
}

/** Options accepted by {@link SecretGuard}. */
export interface SecretGuardOptions {
  /** Added lines to scan (hook scope). Pass `[]` together with `project`. */
  targets: readonly SecretScanTarget[];
  /** When set, the guard also walks the project's source files (project scope). */
  project?: ProjectSecretScope;
  /** Lines longer than this are skipped as generated or minified code (default 2000). */
  maxLineLength?: number;
  /** Stop scanning after this many characters of added text (default 4 MiB). */
  maxScanChars?: number;
}

/** Inline marker that suppresses findings on its line. */
export const SECRET_IGNORE_MARKER = "muraqib-ignore-secret";

/** `Bearer Auth Middleware`: the word after `Bearer` is followed by more words, so it is prose, not a token. */
const BEARER_IN_PROSE = /Bearer\s+[A-Za-z0-9\-._~+/]+=*\s+[A-Za-z]/;
/** Shortest base64 run that counts as key material: below any real PEM body line (64 or 76 characters), above identifiers and `${...}`. */
const MIN_KEY_BODY_RUN = 40;
const BASE64_RUN = new RegExp(`[A-Za-z0-9+/]{${MIN_KEY_BODY_RUN},}`);
/** Lines after a PEM header that are searched for key material. */
const KEY_BODY_WINDOW_LINES = 100;
const PEM_PRIVATE_KEY_HEADER = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/;
const DEFAULT_EXTENSIONS: readonly string[] = ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"];
const DEFAULT_IGNORED_TYPES: readonly string[] = ["pii", "certificate"];
const DEFAULT_MAX_LINE_LENGTH = 2000;
const DEFAULT_MAX_SCAN_CHARS = 4 * 1024 * 1024;

const SKIPPED_BASENAMES = new Set(["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "bun.lockb"]);
const SKIPPED_FILE_PATTERN = /\.(?:min\.(?:js|css)|map|lock|png|jpe?g|gif|webp|ico|pdf|zip|gz|woff2?|ttf|eot|mp[34]|wasm)$/i;

const RECOMMENDATION =
  `Remove the secret from the change and load it from the environment instead. If it was ever pushed, rotate it. ` +
  `For a false positive, add \`${SECRET_IGNORE_MARKER}\` to the line.`;

/** Whether a file's content is worth scanning (lockfiles, minified bundles and binaries are not). Backslash paths work like POSIX ones. */
export function isScannableFile(file: string): boolean {
  return !SKIPPED_BASENAMES.has(path.posix.basename(file.split("\\").join("/"))) && !SKIPPED_FILE_PATTERN.test(file);
}

/** One secret can match several rules (`DB_PASSWORD="..."` is both a password and a database credential); keep the strongest. */
function reportable(matches: readonly SecretMatch[]): SecretMatch[] {
  return matches.some((match) => match.blocking) ? matches.filter((match) => match.blocking) : [...matches];
}

function isEnvFile(file: string): boolean {
  const base = path.posix.basename(file);
  return ENV_FILE_PATTERN.test(base) && !ENV_TEMPLATE_PATTERN.test(base);
}

/** Detects hardcoded secrets, in the added lines of a change or in a whole project, and reports them as {@link AuditIssue}s (see the file header). */
export class SecretGuard extends BaseGuard {
  private readonly options: SecretGuardOptions;

  constructor(options: SecretGuardOptions, context?: AuditContext) {
    super("secret-guard", context);
    this.options = options;
  }

  /**
   * Creates a guard that scans a whole project instead of a list of added lines.
   *
   * @param project - Project scope settings
   * @param context - Optional audit context
   * @returns A guard whose `execute()` walks the project's source files
   */
  static forProject(project: ProjectSecretScope, context?: AuditContext): SecretGuard {
    return new SecretGuard({ targets: [], project }, context);
  }

  async execute(): Promise<AuditResult> {
    const issues: AuditIssue[] = this.options.project === undefined ? [] : this.scanProject(this.options.project);
    let budget = this.options.maxScanChars ?? DEFAULT_MAX_SCAN_CHARS;
    let skipped = 0;
    for (const target of this.options.targets) {
      if (!isScannableFile(target.file)) continue;
      if (budget <= 0) {
        skipped += 1;
        continue;
      }
      budget -= target.lines.reduce((sum, line) => sum + line.text.length, 0);
      issues.push(...this.scanTarget(target));
    }
    if (skipped > 0) issues.push(this.incompleteScanIssue(skipped));
    return this.issues(issues, this.summarize(issues));
  }

  private scanProject(scope: ProjectSecretScope): AuditIssue[] {
    const ignoredTypes = new Set(scope.ignoredTypes ?? DEFAULT_IGNORED_TYPES);
    const files = scanProjectFiles(scope.projectRoot, [...(scope.extensions ?? DEFAULT_EXTENSIONS)], { includeTests: true });
    const issues: AuditIssue[] = [];
    for (const file of files) {
      const relative = file.relativePath.split("\\").join("/");
      if (scope.includeTests === false && isTestPath(relative)) continue;
      const content = blankMarkedLines(file.content, SECRET_IGNORE_MARKER);
      // JSX text (an apostrophe, `//`, `/*`) is not code: blank it so it cannot hide or invent comment lines.
      const comments = commentOnlyLines(mayContainJsx(relative) ? blankJsxText(content) : content);
      const lines = content.split("\n");
      const nonProduction = isNonProductionPath(relative);
      for (const match of findSecrets(content, { file: relative, includeHeuristics: false, ignorePlaceholders: true })) {
        if (ignoredTypes.has(match.type)) continue;
        if (match.type === "private_key" && !this.hasKeyMaterial(match, lines)) continue;
        if (!match.blocking && match.line !== undefined && comments.has(match.line)) continue;
        if (!match.blocking && (nonProduction || this.looksLikeProse(match, lines))) continue;
        issues.push(this.projectMatchIssue(match, relative, nonProduction));
      }
    }
    return issues.sort((a, b) => (a.location?.file ?? "").localeCompare(b.location?.file ?? "") || (a.location?.line ?? 0) - (b.location?.line ?? 0) || a.code.localeCompare(b.code));
  }

  /**
   * A PEM header only counts as a private key when key material follows it: a base64 run of at least
   * {@link MIN_KEY_BODY_RUN} characters on one line (a real body line has 64 or 76; a one-line key with
   * escaped `\\n` is split on them). A header followed by nothing, by a `${key}` interpolation or by prose
   * (a comment, a pattern table, code that builds the PEM at run time) is not a leak.
   */
  private hasKeyMaterial(match: SecretMatch, lines: readonly string[]): boolean {
    if (match.line === undefined) return true;
    const window = lines.slice(match.line - 1, match.line - 1 + KEY_BODY_WINDOW_LINES).join("\n");
    const header = PEM_PRIVATE_KEY_HEADER.exec(window);
    if (header === null) return true;
    const afterHeader = window.slice(header.index + header[0].length);
    const end = afterHeader.indexOf("-----END");
    const body = end < 0 ? afterHeader : afterHeader.slice(0, end);
    return body.split(/\\[nr]|[\r\n]/).some((segment) => BASE64_RUN.test(segment));
  }

  /** A weak match whose "value" is a sentence: a quoted text with spaces, or `Bearer` followed by more words. */
  private looksLikeProse(match: SecretMatch, lines: readonly string[]): boolean {
    if (match.valueHasWhitespace === true) return true;
    const text = match.line === undefined ? undefined : lines[match.line - 1];
    return match.type === "bearer_token" && text !== undefined && BEARER_IN_PROSE.test(text);
  }

  private projectMatchIssue(match: SecretMatch, file: string, nonProduction: boolean): AuditIssue {
    const blocking = match.blocking && !nonProduction;
    const where = match.line === undefined ? file : `${file}:${match.line}`;
    return this.createIssue(
      `SECRET_${match.type.toUpperCase()}`,
      blocking ? "critical" : "warning",
      match.blocking ? "Hardcoded secret" : "Possible secret",
      `${match.description} (${match.pattern}) at ${where}`,
      match.line === undefined ? { file } : { file, line: match.line },
      RECOMMENDATION,
      ["security", "secrets", match.type, ...(nonProduction ? ["non-production"] : [])]
    );
  }

  private incompleteScanIssue(skipped: number): AuditIssue {
    return this.createIssue(
      "SECRET_SCAN_INCOMPLETE",
      "warning",
      "Secret scan incomplete",
      `${skipped} file(s) were not scanned because the change is too large to scan quickly.`,
      undefined,
      "Run `muraqib audit` to scan the whole project.",
      ["security", "secrets"]
    );
  }

  private summarize(issues: readonly AuditIssue[]): string {
    const blocking = issues.filter((issue) => issue.severity === "critical").length;
    if (issues.length === 0) return "No secrets found";
    return blocking > 0 ? `${blocking} secret(s) found that block the change` : `${issues.length} possible secret(s) found`;
  }

  private scanTarget(target: SecretScanTarget): AuditIssue[] {
    const maxLength = this.options.maxLineLength ?? DEFAULT_MAX_LINE_LENGTH;
    const envFile = isEnvFile(target.file);
    const issues: AuditIssue[] = [];
    for (const { line, text } of target.lines) {
      if (text.length > maxLength || text.includes(SECRET_IGNORE_MARKER)) continue;
      const matches = reportable(findSecrets(text, { file: target.file, line, includeHeuristics: false, ignorePlaceholders: true }));
      // In an env file a value that is exposed is one critical issue; the advisory matches of the same line would only repeat it.
      if (envFile && !matches.some((match) => match.blocking) && this.hasExposedEnvValue(text)) {
        issues.push(this.envIssue(target.file, line));
        continue;
      }
      issues.push(...matches.map((match) => this.matchIssue(match, target.file, line)));
    }
    return issues;
  }

  private hasExposedEnvValue(text: string): boolean {
    return parseEnvEntries(text).some((entry) => isExposedEnvValue(entry.key, entry.value, new Set()));
  }

  private matchIssue(match: SecretMatch, file: string, line: number): AuditIssue {
    const blocking = match.blocking;
    return this.createIssue(
      `SECRET_${match.type.toUpperCase()}`,
      blocking ? "critical" : "warning",
      blocking ? "Hardcoded secret" : "Possible secret",
      `${match.description} (${match.pattern}) at ${file}:${line}`,
      { file, line },
      RECOMMENDATION,
      ["security", "secrets", match.type]
    );
  }

  private envIssue(file: string, line: number): AuditIssue {
    return this.createIssue(
      "SECRET_ENV_VALUE",
      "critical",
      "Hardcoded secret",
      `An environment file entry that looks like a real secret value at ${file}:${line} (value hidden)`,
      { file, line },
      `Do not commit real secrets in ${path.posix.basename(file)}; keep it out of version control and commit a template such as .env.example instead.`,
      ["security", "secrets", "env"]
    );
  }
}
