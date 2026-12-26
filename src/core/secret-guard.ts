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
 *   The password of a database on a public host (`postgres://app:...@db.shop.io`, or `host` and `password` of a
 *   database configuration object) is `critical` too, when all of it is certain (see `remote-database.ts`).
 * - `warning`: ambiguous or public-by-design (publishable keys, JWTs, `password = "..."`, a secret-named
 *   key such as `apiKey: "..."` holding a random-looking value, a name that can only hold a key (`cryptoKey`,
 *   `cookieSecret`) holding a generated token or a phrase of four words or more, a Bearer token not tied to a known
 *   format, an HTTP Basic credential (`Basic <base64>` that decodes to `user:password`, `Buffer.from("u:p")`,
 *   `btoa("u:p")`) and a URL with a password (`scheme://user:password@host`)); reported but never blocking.
 *
 * Documented example keys (AWS's `AKIAIOSFODNN7EXAMPLE`, Stripe's docs keys, ...) and obvious placeholders (`xxxx`,
 * `your-key-here`, a value ending `EXAMPLE`) are not reported: see `src/utils/known-example-values.ts`. In the added-lines scope a
 * real-format key in documentation (`*.md`) or an `.env.example` template is demoted to `warning`. In a test or fixture
 * file only, a value that says `test` / `fake` / `dummy` / `mock` followed by a short cycled pattern is not reported.
 *
 * A value that is only a variable (`'$password'`, `{{password}}`) is not reported.
 *
 * A line containing `muraqib-ignore-secret` acknowledges a false positive in the code that triggers it. The hook skips
 * it; the project scope lists the finding as suppressed (location only), and in CI a critical secret still blocks (see
 * `secret-suppression.ts`).
 *
 * Two scopes share one detector:
 * - added-lines scope (`targets`): the git pre-commit hook; unchanged behaviour.
 * - project scope (`project`, see {@link SecretGuard.forProject}): searches every text file of a project for
 *   `muraqib audit` (source, JSON, YAML, TOML, HTML, `public/`, generated and minified files; see `secret-files.ts` for
 *   the selection). A file it cannot read is listed in `SECRET_SCAN_INCOMPLETE`. Tests (`tests/`, `*.test.*`, `*.spec.*`) are scanned like any file but
 *   follow the non-production rules, as do documentation and `.env.example` templates: a weak match there is skipped and a strong one is a `warning`, never
 *   `critical`. Public certificates and PII matches are skipped, and a weak (warning) match on a
 *   comment-only line is reported as nothing, since a doc comment such as `password = "..."` is an
 *   example, not a credential.
 *
 * The project scope also reports `REACT_PUBLIC_ENV_SECRET` (`warning`): a variable with a browser-exposed prefix
 * (`NEXT_PUBLIC_`, `VITE_`, `REACT_APP_`, `EXPO_PUBLIC_`, `GATSBY_`, `PUBLIC_`) whose NAME says secret
 * (`NEXT_PUBLIC_API_SECRET`, `VITE_ADMIN_PASSWORD`), set to a real-looking value in a `.env*` file of the project
 * root (read from disk, so a gitignored file or a folder without git counts) or read in source
 * (`process.env.X`, `import.meta.env.X`). Names that are public by design (`..._ANON_KEY`, `..._PUBLISHABLE_KEY`,
 * `..._SITE_KEY`, `..._DSN`) are never reported, and the message holds the variable name only, never the value.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "path";
import { BaseGuard } from "./base-guard.js";
import { ENV_FILE_PATTERN, ENV_TEMPLATE_PATTERN, parseEnvEntries } from "./helpers/env-parser.js";
import { findSecrets, isExposedEnvValue } from "./secret-detector.js";
import type { SecretMatch } from "./secret-detector.js";
import type { AuditContext, AuditIssue, AuditResult } from "./types.js";
import { isCiEnvironment, SECRET_SCAN_INCOMPLETE_CODE, suppressSecretFinding } from "./secret-suppression.js";
import { recordSkippedFile } from "../utils/skipped-files.js";
import { outsideProjectCheck } from "../shared/fs-safe.js";
import { listSecretFiles, readSecretFile } from "../utils/secret-files.js";
import { blankMarkedLines, isIgnoreDisabled, keepMarkedLines } from "../utils/muraqib-ignore.js";
import { generatedSourceKind, MAX_SOURCE_LINE_LENGTH } from "../utils/generated-file.js";
import { isDocumentationOrTemplatePath } from "../utils/known-example-values.js";
import { isNonProductionPath, isTestPath } from "../utils/non-production-path.js";
import { blankJsxText, mayContainJsx } from "../utils/jsx-text.js";
import { commentOnlyLines } from "../utils/source-code-mask.js";
import { publicEnvPrefix, publicEnvSecretReads, publicEnvSecretsInEnvFile } from "./public-env-secret.js";
import type { PublicEnvSecret } from "./public-env-secret.js";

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
  /** Only scan these extensions, without the dot (default: every text file). */
  extensions?: readonly string[];
  /** Scan spec files and the `tests/` folder too, under the non-production rules (default true; pass false to leave them out). */
  includeTests?: boolean;
  /** Match types that are never reported (default `pii` and `certificate`). */
  ignoredTypes?: readonly string[];
  /** Whether the run is in CI, where a suppressed critical secret still blocks (default: from the `CI` variable). */
  ci?: boolean;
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
const SCRIPT_FILE = /\.[cm]?[jt]sx?$/;
/** A comment line of a YAML, TOML, shell or properties file. */
const HASH_COMMENT = /^\s*(?:#|\/\/)/;
/** A line that starts as a comment in any language; the hook sees single lines, so this is all it can tell. */
const COMMENT_LINE = /^\s*(?:#|\/\/|\/?\*|<!--)/;
/** Files named in the incomplete-scan warning; the rest are only counted. */
const NOT_SCANNED_SHOWN = 10;
const DEFAULT_IGNORED_TYPES: readonly string[] = ["pii", "certificate"];
const DEFAULT_MAX_LINE_LENGTH = 2000;
const DEFAULT_MAX_SCAN_CHARS = 4 * 1024 * 1024;

const SKIPPED_BASENAMES = new Set(["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "bun.lockb"]);
const SKIPPED_FILE_PATTERN = /\.(?:min\.(?:js|css)|map|lock|png|jpe?g|gif|webp|ico|pdf|zip|gz|woff2?|ttf|eot|mp[34]|wasm)$/i;

const RECOMMENDATION =
  `Remove the secret from the change and load it from the environment instead. If it was ever pushed, rotate it. ` +
  `For a false positive, add \`${SECRET_IGNORE_MARKER}\` to the line.`;

/** Largest `.env` file read for public-prefixed secrets. */
const MAX_ENV_FILE_BYTES = 1024 * 1024;

/**
 * The `.env*` files in the project root (`.env`, `.env.local`, `.env.production`, `.env.example`, ...), found on disk
 * whether or not git tracks them. Test environments (`.env.test`) and files over 1 MB are left out.
 */
function listEnvFiles(projectRoot: string): string[] {
  const isOutside = outsideProjectCheck(projectRoot);
  let names: string[];
  try {
    names = readdirSync(projectRoot);
  } catch {
    return [];
  }
  return names
    .filter((name) => ENV_FILE_PATTERN.test(name) && !name.split(".").includes("test"))
    .filter((name) => {
      try {
        const file = path.join(projectRoot, name);
        if (isOutside(file)) {
          recordSkippedFile(file, "outsideProject");
          return false;
        }
        const stats = statSync(file);
        return stats.isFile() && stats.size <= MAX_ENV_FILE_BYTES;
      } catch {
        return false;
      }
    })
    .sort();
}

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
    const extensions = scope.extensions;
    const files = listSecretFiles(scope.projectRoot).filter((file) => extensions === undefined || extensions.includes(path.extname(file.relativePath).slice(1)));
    const issues: AuditIssue[] = [];
    const notScanned: string[] = [];
    const firstReads = new Map<string, { file: string; line: number }>();
    const ci = scope.ci ?? isCiEnvironment();
    const isOutside = outsideProjectCheck(scope.projectRoot);
    for (const file of files) {
      const relative = file.relativePath;
      if (scope.includeTests === false && isTestPath(relative)) continue;
      if (isOutside(file.path)) {
        recordSkippedFile(file.path, "outsideProject");
        continue;
      }
      const read = readSecretFile(file);
      if ("missing" in read) continue;
      if ("skipped" in read) {
        notScanned.push(`${relative} (${read.skipped === "tooLarge" ? "too large" : "unreadable"})`);
        continue;
      }
      const marked = !isIgnoreDisabled() && read.text.includes(SECRET_IGNORE_MARKER);
      const content = marked ? blankMarkedLines(read.text, SECRET_IGNORE_MARKER) : read.text;
      issues.push(...this.fileIssues(scope, relative, content, read.binary, content, read.text));
      if (marked) {
        const suppressed = this.fileIssues(scope, relative, keepMarkedLines(read.text, SECRET_IGNORE_MARKER), read.binary, read.text);
        issues.push(...suppressed.map((issue) => suppressSecretFinding(issue, "muraqib-ignore-secret", ci)));
      }
      if (SCRIPT_FILE.test(relative) && !isNonProductionPath(relative) && generatedSourceKind(read.text) === undefined) {
        for (const found of publicEnvSecretReads(relative, content)) if (!firstReads.has(found.name)) firstReads.set(found.name, { file: relative, line: found.line });
      }
    }
    issues.push(...this.publicEnvIssues(scope.projectRoot, firstReads, ci));
    if (notScanned.length > 0) issues.push(this.notScannedIssue(notScanned));
    return issues.sort((a, b) => (a.location?.file ?? "").localeCompare(b.location?.file ?? "") || (a.location?.line ?? 0) - (b.location?.line ?? 0) || a.code.localeCompare(b.code));
  }

  /**
   * The findings of one file's `content`. `original` is the whole text when `content` is a part of it (the marked
   * lines), for the checks that look around a match. `context` is the whole text whenever some lines of it are blank.
   */
  private fileIssues(scope: ProjectSecretScope, file: string, content: string, binary: boolean, original: string = content, context: string = original): AuditIssue[] {
    const ignoredTypes = new Set(scope.ignoredTypes ?? DEFAULT_IGNORED_TYPES);
    const script = SCRIPT_FILE.test(file);
    const matches = findSecrets(content, { file, context, includeHeuristics: false, ignorePlaceholders: true, skipLabelValues: !script }).filter(
      // A binary file is only judged by what is unmistakably a credential.
      (match) => !ignoredTypes.has(match.type) && (match.blocking || !binary)
    );
    if (matches.length === 0) return [];
    const lines = original.split("\n");
    // JSX text (an apostrophe, `//`, `/*`) is not code: blank it so it cannot hide or invent comment lines.
    const comments = script && matches.some((match) => !match.blocking) ? commentOnlyLines(mayContainJsx(file) ? blankJsxText(original) : original) : undefined;
    const isComment = (line: number): boolean => (comments === undefined ? HASH_COMMENT.test(lines[line - 1] ?? "") : comments.has(line));
    // Test data, examples, documentation and templates show credential shapes far more often than they leak one.
    const nonProduction = isNonProductionPath(file) || isDocumentationOrTemplatePath(file);
    return matches.flatMap((match) => {
      if (match.type === "private_key" && !this.hasKeyMaterial(match, lines)) return [];
      if (!match.blocking && match.line !== undefined) {
        // A weak match in a minified line of code is library text, not an assignment somebody wrote.
        const minified = script && (lines[match.line - 1]?.length ?? 0) > MAX_SOURCE_LINE_LENGTH;
        if (minified || isComment(match.line)) return [];
      }
      if (!match.blocking && (nonProduction || this.looksLikeProse(match, lines))) return [];
      return [this.projectMatchIssue(match, file, nonProduction)];
    });
  }

  private notScannedIssue(files: readonly string[]): AuditIssue {
    const more = files.length - NOT_SCANNED_SHOWN;
    return this.createIssue(
      SECRET_SCAN_INCOMPLETE_CODE,
      "warning",
      "Secret scan incomplete",
      `${files.length} file(s) were not scanned for secrets: ${files.slice(0, NOT_SCANNED_SHOWN).join(", ")}${more > 0 ? ` and ${more} more` : ""}`,
      undefined,
      "Check these files by hand, or make them readable and smaller than 5 MB.",
      ["security", "secrets"]
    );
  }

  /**
   * Secret-named variables that carry a public prefix (`NEXT_PUBLIC_*`, `VITE_*`, ...): the bundler sends them to every
   * browser. Reports each such entry the project's own `.env*` files set to a real-looking value (read from disk, so a
   * gitignored file or a folder without git is covered) and the first read of each such name in source. Names only: the
   * value never enters an issue. See the header of `public-env-secret.ts`.
   */
  private publicEnvIssues(projectRoot: string, firstReads: ReadonlyMap<string, { file: string; line: number }>, ci: boolean): AuditIssue[] {
    const issues: AuditIssue[] = [];
    for (const name of listEnvFiles(projectRoot)) {
      let text: string;
      try {
        text = readFileSync(path.join(projectRoot, name), "utf-8");
      } catch {
        continue;
      }
      const lines = text.split(/\r?\n/);
      const marked = (line: number): boolean => !isIgnoreDisabled() && (lines[line - 1] ?? "").includes(SECRET_IGNORE_MARKER);
      for (const found of publicEnvSecretsInEnvFile(text)) {
        const issue = this.publicEnvIssue(found, name, "is set in");
        issues.push(marked(found.line) ? suppressSecretFinding(issue, "muraqib-ignore-secret", ci) : issue);
      }
    }
    for (const [variable, where] of firstReads) issues.push(this.publicEnvIssue({ name: variable, line: where.line }, where.file, "is read in"));
    return issues;
  }

  private publicEnvIssue(found: PublicEnvSecret, file: string, verb: string): AuditIssue {
    return this.createIssue(
      "REACT_PUBLIC_ENV_SECRET",
      "warning",
      "Secret exposed to the browser",
      `${found.name} ${verb} ${file}:${found.line}; its \`${publicEnvPrefix(found.name) ?? ""}\` prefix makes the bundler send it to every browser, so a secret kept there is public`,
      { file, line: found.line },
      `Rename it without the public prefix and read it only on the server (an API route or a server action), and rotate the value if it was ever deployed. If it is public by design, add \`${SECRET_IGNORE_MARKER}\` to the line.`,
      ["security", "secrets", "env", "react"]
    );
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
    const certain = match.blocking || match.remoteDatabase === true;
    const blocking = certain && !nonProduction;
    const where = match.line === undefined ? file : `${file}:${match.line}`;
    return this.createIssue(
      `SECRET_${match.type.toUpperCase()}`,
      blocking ? "critical" : "warning",
      certain ? "Hardcoded secret" : "Possible secret",
      `${match.description} (${match.pattern}) at ${where}`,
      match.line === undefined ? { file } : { file, line: match.line },
      RECOMMENDATION,
      ["security", "secrets", match.type, ...(nonProduction ? ["non-production"] : [])]
    );
  }

  private incompleteScanIssue(skipped: number): AuditIssue {
    return this.createIssue(
      SECRET_SCAN_INCOMPLETE_CODE,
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
    const listed = issues.filter((issue) => issue.severity !== "info").length;
    if (listed === 0) return issues.length === 0 ? "No secrets found" : `No secrets found (${issues.length} suppressed)`;
    return blocking > 0 ? `${blocking} secret(s) found that block the change` : `${listed} possible secret(s) found`;
  }

  private scanTarget(target: SecretScanTarget): AuditIssue[] {
    const maxLength = this.options.maxLineLength ?? DEFAULT_MAX_LINE_LENGTH;
    const envFile = isEnvFile(target.file);
    const illustration = isDocumentationOrTemplatePath(target.file);
    const testData = isNonProductionPath(target.file);
    const issues: AuditIssue[] = [];
    for (const { line, text } of target.lines) {
      if (text.length > maxLength || text.includes(SECRET_IGNORE_MARKER)) continue;
      const matches = reportable(findSecrets(text, { file: target.file, line, includeHeuristics: false, ignorePlaceholders: true }));
      // In an env file a value that is exposed is one critical issue; the advisory matches of the same line would only repeat it.
      if (envFile && !matches.some((match) => match.blocking) && this.hasExposedEnvValue(text)) {
        issues.push(this.envIssue(target.file, line));
        continue;
      }
      issues.push(...matches.map((match) => this.matchIssue(match, target.file, line, illustration || (!match.blocking && (testData || COMMENT_LINE.test(text))))));
    }
    return issues;
  }

  private hasExposedEnvValue(text: string): boolean {
    return parseEnvEntries(text).some((entry) => isExposedEnvValue(entry.key, entry.value, new Set()));
  }

  /** A credential-shaped value in documentation or an `.env.example` template is an illustration far more often than a leak: it is reported, as a warning that does not block. */
  private matchIssue(match: SecretMatch, file: string, line: number, illustration: boolean): AuditIssue {
    const blocking = (match.blocking || match.remoteDatabase === true) && !illustration;
    return this.createIssue(
      `SECRET_${match.type.toUpperCase()}`,
      blocking ? "critical" : "warning",
      blocking ? "Hardcoded secret" : "Possible secret",
      `${match.description} (${match.pattern}) at ${file}:${line}`,
      { file, line },
      RECOMMENDATION,
      ["security", "secrets", match.type, ...(illustration ? ["documentation"] : [])]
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
