import fs from "fs";
import path from "path";
import { BaseGuard } from "../core/base-guard.js";
import type { AuditResult, AuditIssue, AuditContext } from "../core/types.js";
import { scanProjectFiles } from "../utils/file-scanner.js";
import { toPosix } from "../shared/paths.js";
import { maskLiteralsAndComments } from "../utils/code-mask.js";
import { blankJsxText, mayContainJsx } from "../utils/jsx-text.js";
import { createLazyLineLocator, type LineLocator } from "../utils/line-index.js";
import { extensionsToScan, ruleAppliesTo } from "../utils/rule-extensions.js";
import { stripBom } from "../shared/json-text.js";

/**
 * Result of a dead code audit
 * @interface DeadCodeAuditResult
 */
export interface DeadCodeAuditResult {
  isClean: boolean;
  reports: string[];
  emptyFunctions: string[];
  unreachableBranches: string[];
  unusedExports: string[];
}

/**
 * Every source extension in which an export may be consumed: a name used in any of them keeps the export alive.
 * MDX pages, Astro, Vue and Svelte templates import and render components too.
 */
const CONSUMER_EXTENSIONS: string[] = ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "mdx", "astro", "vue", "svelte"];
/** `.ts` plus `.tsx`, `.mts`, `.cts` and `.jsx`: the extensions the dead-code rules passed the trial on. */
const DEAD_CODE_EXTENSIONS: readonly string[] = ["ts", "tsx", "mts", "cts", "jsx"];

/**
 * File extensions each dead-code rule is enabled on (without the dot). A rule that is not listed, or whose
 * list is `undefined`, runs on `.ts` files only until a trial on real projects shows it is safe elsewhere.
 * An extension is added only after a manual review of the findings on real projects showed that the rule stays
 * accurate there, with deliberate no-ops and template text skipped (a historical review, not reproducible by a
 * single command).
 * `.js`, `.mjs` and `.cjs` are not on the list yet.
 */
const DEAD_CODE_RULE_EXTENSIONS: Readonly<Record<"EMPTY_FUNCTION" | "UNREACHABLE_CODE" | "UNUSED_EXPORT", readonly string[] | undefined>> = {
  EMPTY_FUNCTION: DEAD_CODE_EXTENSIONS,
  UNREACHABLE_CODE: DEAD_CODE_EXTENSIONS,
  UNUSED_EXPORT: DEAD_CODE_EXTENSIONS,
};
/** Every extension at least one dead-code rule is enabled on: the files `dead-code-guard` reads. */
export const DEAD_CODE_RULE_ENABLED_EXTENSIONS: readonly string[] = extensionsToScan(Object.values(DEAD_CODE_RULE_EXTENSIONS));
const IDENTIFIER_REGEX = /[A-Za-z_$][\w$]*/g;
/**
 * A jump statement at the start of a line. Accepts "return x;" and "break;"; rejects "return: $Return;" and "return?: T;"
 * (a type member or object key that is named like a keyword is not a jump).
 */
const JUMP_STATEMENT_REGEX = /^(?:return|throw|break|continue)\b(?!\s*[:?])/;

/** Public entry points and barrels are the package API: their exports are consumed outside the repo. */
function isEntryOrBarrel(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, "/");
  return normalized.startsWith("src/index") || /(^|\/)index\.[cm]?[jt]sx?$/.test(normalized) || normalized.startsWith("src/core/");
}

/**
 * Files a framework loads by convention, so their exports (`default`, `metadata`, `generateStaticParams`,
 * `getServerSideProps`, `dynamic`, `runtime`, `loader`, `action`, story `Default`, `useMDXComponents`) are consumed
 * without an import: Next.js `app/` routes and special files, everything under `pages/` or `routes/`,
 * `middleware`, `instrumentation`, `mdx-components`, and Storybook `*.stories.*` files.
 */
const FRAMEWORK_ENTRY =
  /(?:^|\/)(?:pages|routes)\/|(?:^|\/)(?:src\/)?(?:middleware|instrumentation|instrumentation-client|mdx-components)\.[cm]?[jt]sx?$|\.stories\.[cm]?[jt]sx?$/;

/** Next.js `app/` special files (`page`, `layout`, `route`, ...), checked by path segments rather than a regex. */
const APP_SPECIAL_FILE =
  /^(?:page|layout|route|loading|error|global-error|not-found|template|default|opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|manifest)\.[cm]?[jt]sx?$/;

/** Whether a file is loaded by a framework convention rather than imported (backslash paths work too). */
export function isFrameworkEntry(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, "/");
  if (FRAMEWORK_ENTRY.test(normalized)) return true;
  const segments = normalized.split("/");
  const file = segments[segments.length - 1] ?? "";
  return segments.slice(0, -1).includes("app") && APP_SPECIAL_FILE.test(file);
}

/** Maps a built path from package.json (`./dist/foo.js`) back to its source file (`src/foo.ts`). */
function distToSource(value: string): string | undefined {
  const match = /^\.?\/?(?:dist|build|lib)\/(.+?)(?:\.d)?\.[cm]?[jt]s$/.exec(value);
  return match?.[1] ? `src/${match[1]}.ts` : undefined;
}

function collectPackageTargets(value: unknown, out: string[]): void {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => collectPackageTargets(v, out));
  else if (typeof value === "object" && value !== null) {
    Object.values(value as Record<string, unknown>).forEach((v) => collectPackageTargets(v, out));
  }
}

/** Source files declared as package entrypoints through `main`, `types`, `module` or `exports`. */
function readPackageEntrypoints(targetPath: string): Set<string> {
  const entries = new Set<string>();
  try {
    const pkg: unknown = JSON.parse(stripBom(fs.readFileSync(path.join(targetPath, "package.json"), "utf-8")));
    if (typeof pkg !== "object" || pkg === null) return entries;
    const record = pkg as Record<string, unknown>;
    const targets: string[] = [];
    for (const key of ["main", "types", "module", "exports"]) collectPackageTargets(record[key], targets);
    for (const target of targets) {
      const source = distToSource(target);
      if (source) entries.add(source);
    }
  } catch {
    // no readable package.json: fall back to the index/barrel heuristics only
  }
  return entries;
}

/** What `./x` in `export * from "./x"` can resolve to: a file of any extension a rule reads, or a folder's index. */
const STAR_RE_EXPORT_SUFFIXES: readonly string[] = [".ts", ".tsx", ".mts", ".cts", ".jsx", "/index.ts", "/index.tsx", "/index.mts", "/index.cts", "/index.jsx"];

/** Resolves `export * from "./x"` re-exports of a barrel to the relative source paths they publish. */
function resolveStarReExports(barrelPath: string, content: string, knownFiles: Set<string>): string[] {
  const resolved: string[] = [];
  const starRegex = /export\s+(?:type\s+)?\*(?:\s+as\s+\w+)?\s+from\s+["'](\.[^"']*)["']/g;
  let m: RegExpExecArray | null;
  while ((m = starRegex.exec(content)) !== null) {
    const base = path.posix.join(path.posix.dirname(barrelPath), (m[1] ?? "").replace(/\.[cm]?js$/, ""));
    for (const candidate of STAR_RE_EXPORT_SUFFIXES.map((suffix) => `${base}${suffix}`)) {
      if (knownFiles.has(candidate)) resolved.push(candidate);
    }
  }
  return resolved;
}

/** Counts whole-identifier occurrences of `name`; every regex metacharacter in `name` is escaped. */
export function countOccurrences(content: string, name: string): number {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (content.match(new RegExp(`(?<![\\w$])${escaped}(?![\\w$])`, "g")) ?? []).length;
}

const LINE_TERMINATORS = new Set(["\n", "\r", "\u2028", "\u2029"]);

/** Index just past the closing `quote` of a literal opened at `open`, or -1 when it is unterminated. Linear. */
function findStringEnd(line: string, open: number, quote: string): number {
  for (let i = open + 1; i < line.length; i++) {
    const ch = line[i];
    if (ch === quote) return i + 1;
    if (ch === "\\") {
      const next = line[i + 1];
      if (next === undefined || LINE_TERMINATORS.has(next)) return -1;
      i++;
    }
  }
  return -1;
}

/**
 * Cuts the line at the first `//` that is outside a string and collapses string literals to `""`
 * (so `"https://x"` keeps its `//`: it is text, not a comment).
 * Single linear pass: an unterminated quote of one kind cannot be closed by any later quote of the
 * same kind, so it is remembered and never rescanned.
 */
export function stripStringsAndComments(line: string): string {
  const unterminated = new Set<string>();
  let out = "";
  let i = 0;
  while (i < line.length) {
    const ch = line[i] ?? "";
    if (ch === "/" && line[i + 1] === "/") break;
    if ((ch === '"' || ch === "'" || ch === "`") && !unterminated.has(ch)) {
      const end = findStringEnd(line, i, ch);
      if (end === -1) {
        unterminated.add(ch);
      } else {
        out += '""';
        i = end;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

function bracketDelta(line: string): number {
  let delta = 0;
  for (const ch of stripStringsAndComments(line)) {
    if (ch === "(" || ch === "[" || ch === "{") delta++;
    else if (ch === ")" || ch === "]" || ch === "}") delta--;
  }
  return delta;
}

const MAX_STATEMENT_LINES = 40;

const isBlankOrLineComment = (line: string): boolean => line === "" || line.startsWith("//");

/** `if (x)\n  return y;` has no braces: the jump only guards that branch, so nothing after it is dead. */
function isGuardedJump(lines: string[], index: number): boolean {
  let p = index - 1;
  while (p >= 0 && isBlankOrLineComment((lines[p] ?? "").trim())) p--;
  const previous = p >= 0 ? stripStringsAndComments(lines[p] ?? "").trim() : "";
  return previous.endsWith(")") || previous === "else" || previous.endsWith("=>");
}

/** Index of the line where the (possibly multi-line) jump statement starting at `start` ends, or -1. */
function jumpStatementEnd(lines: string[], start: number): number {
  let depth = 0;
  for (let j = start; j < Math.min(lines.length, start + MAX_STATEMENT_LINES); j++) {
    depth += bracketDelta(lines[j] ?? "");
    const code = stripStringsAndComments(lines[j] ?? "").trim();
    if (depth <= 0 && (code.endsWith(";") || /^(?:break|continue|return|throw)$/.test(code) || depth < 0)) {
      return depth < 0 ? -1 : j;
    }
  }
  return -1;
}

/** Index of the first line at or after `from` that is code (not blank or a comment). */
function nextCodeIndex(lines: string[], from: number): number {
  let n = from;
  while (n < lines.length) {
    const next = (lines[n] ?? "").trim();
    if (next !== "" && !next.startsWith("//") && !next.startsWith("*") && !next.startsWith("/*")) break;
    n++;
  }
  return n;
}

/** Whether `next` (the line after a jump) is normal code: a block end, `case`/`default`/`else`, or a hoisted function. */
function isReachableAfterJump(next: string): boolean {
  return (
    next === "" ||
    /^[}\])]/.test(next) ||
    /^(?:case\b|default\s*:|else\b)/.test(next) ||
    /^(?:async\s+)?function\b/.test(next)
  );
}

/**
 * Returns the 1-based line numbers of statements that sit directly after a complete
 * `return`/`throw`/`break`/`continue` statement inside the same block.
 * A closing brace, `case`, `default` or `else` after the jump is normal code, not dead code.
 */
export function findUnreachableLines(lines: string[]): number[] {
  const found: number[] = [];

  for (let i = 0; i < lines.length; i++) {
    if (!JUMP_STATEMENT_REGEX.test((lines[i] ?? "").trim()) || isGuardedJump(lines, i)) continue;

    const end = jumpStatementEnd(lines, i);
    if (end === -1) continue;

    const n = nextCodeIndex(lines, end + 1);
    const next = n < lines.length ? (lines[n] ?? "").trim() : "";
    if (!isReachableAfterJump(next)) found.push(n + 1);
  }
  return found;
}

/**
 * A project file as the dead-code rules read it: `content` (JSX text blanked) for the suppression comments, and
 * `code` (strings, template text and comments masked as well) for everything that looks at statements, so a
 * `return` or an `export` inside a template literal or a comment is not code.
 */
type ScannedFile = ReturnType<typeof scanProjectFiles>[number] & { code: string };

const SUPPRESSION_MARKER = /\/\/\s*muraqib-(?:ignore-dead|unreachable)\b/;

interface Suppressions {
  /** A comment-only marker line silences the whole file. */
  wholeFile: boolean;
  /** A marker trailing code silences findings reported on that line only. */
  lines: Set<number>;
}

/** Reads suppression comments; markers inside string literals do not count because a real comment must start with `//`. */
function readSuppressions(content: string): Suppressions {
  const suppressions: Suppressions = { wholeFile: false, lines: new Set() };
  content.split("\n").forEach((line, index) => {
    const marker = SUPPRESSION_MARKER.exec(line);
    if (!marker) return;
    if (line.slice(0, marker.index).trim() === "") suppressions.wholeFile = true;
    else suppressions.lines.add(index + 1);
  });
  return suppressions;
}

/**
 * Inverted identifier index: each identifier maps to the set of project files that mention it, built once per audit.
 * An export counts as used when its name appears in ANY other project file: sources, specs,
 * tests, bin scripts and plain JS consumers included (not only `import ... from` lines in src).
 * Looking a name up is O(1), where asking every file in turn made the audit quadratic in the file count.
 *
 * @param targetPath - Project root
 * @returns Identifier -> absolute paths of the files that contain it
 */
function indexIdentifiers(targetPath: string): Map<string, Set<string>> {
  const filesByIdentifier = new Map<string, Set<string>>();
  for (const consumer of scanProjectFiles(targetPath, CONSUMER_EXTENSIONS, { includeTests: true })) {
    for (const identifier of new Set(consumer.content.match(IDENTIFIER_REGEX) ?? [])) {
      const files = filesByIdentifier.get(identifier);
      if (files === undefined) filesByIdentifier.set(identifier, new Set([consumer.path]));
      else files.add(consumer.path);
    }
  }
  return filesByIdentifier;
}

/** Package entrypoints (and anything they `export *` from) are public API consumed outside the repo. */
function collectPublicFiles(targetPath: string, scannedFiles: ScannedFile[]): Set<string> {
  const knownFiles = new Set(scannedFiles.map((f) => toPosix(f.relativePath)));
  const publicFiles = readPackageEntrypoints(targetPath);
  for (const f of scannedFiles) {
    const rel = toPosix(f.relativePath);
    if (isEntryOrBarrel(rel) || publicFiles.has(rel)) {
      for (const reExported of resolveStarReExports(rel, f.content, knownFiles)) publicFiles.add(reExported);
    }
  }
  return publicFiles;
}

/**
 * `function name() {}` and `name = () => {}`. The type annotation stays on one line (`name: Handler = () => {}`),
 * so a generic that spans lines (`useForm<{ firstName: string }>({ ... }) => {}`) is not read as one, and it may
 * hold an arrow type (`reset: () => void = () => {}`). A parameter list is read for 2,000 characters at most, so a file of
 * unclosed parentheses is not scanned to its end from every one of them.
 */
const EMPTY_FUNCTION_REGEX = /(?:function\s+(\w+)\s*\([^)]{0,2000}\)|(\w+)\s*(?::[^\n;{}]*?)?=\s*(?:async\s*)?\([^)]{0,2000}\)\s*=>)\s*{\s*}/g;

/** Names of a callback slot: an empty body there is how "do nothing" is written. */
const PLACEHOLDER_NAME = /^(?:handler|callback|cb|listener)$/i;
/** `noop`, `_noop`, `noopRef`, `noopLogger`: a function named after doing nothing is deliberately empty. */
const NOOP_NAME = /^_?noop/i;
/** `onClick`, `onChange`, `handleSubmit`: an event handler or callback prop whose default is a no-op. */
const HANDLER_NAME = /^(?:on|handle)[A-Z_]/;

/**
 * Whether an empty function is a deliberate no-op: a `noop` name, a placeholder or handler name, a default value
 * (`{ onClose = () => {} }`, `(cb = () => {})`), which is how optional callbacks are written, or a `let` / `var`
 * that is reassigned later (`let unsubscribe = () => {}`), or a no-op assigned to a member of another object
 * (`stream._read = () => {}`), which stubs a method.
 *
 * @param code - The file's masked source
 * @param index - Offset of the match
 * @param name - The name the function is bound to
 * @param isArrow - Whether it is an arrow assigned to `name` (a `function name() {}` declaration is never a default value)
 * @returns `true` when the function is meant to do nothing
 */
function isIntentionalNoop(code: string, index: number, name: string, isArrow: boolean): boolean {
  if (NOOP_NAME.test(name) || PLACEHOLDER_NAME.test(name) || HANDLER_NAME.test(name)) return true;
  if (!isArrow) return false;
  // `stream._read = () => {}`: assigning a no-op to a member of another object overrides (stubs) a method on purpose.
  if (code.charAt(index - 1) === ".") return true;
  const before = code.slice(0, index).trimEnd();
  return before.endsWith("{") || before.endsWith(",") || before.endsWith("(") || /(?:^|[^\w$])(?:let|var)$/.test(before);
}

function reportEmptyFunctions({ relativePath, content, code }: ScannedFile, lineAt: LineLocator, suppressed: Set<number>, out: DeadCodeAuditResult): void {
  const emptyFuncRegex = new RegExp(EMPTY_FUNCTION_REGEX.source, "g");
  let match: RegExpExecArray | null;
  while ((match = emptyFuncRegex.exec(code)) !== null) {
    const name = match[1] || match[2] || "anonymous";
    if (isIntentionalNoop(code, match.index, name, match[1] === undefined)) continue;
    // A comment in the body (`() => { /* noop */ }`) says the emptiness is deliberate; it is blanked in `code`.
    if (!/\{\s*\}$/.test(content.slice(match.index, match.index + match[0].length))) continue;
    const lineNum = lineAt(match.index);
    if (suppressed.has(lineNum)) continue;
    out.emptyFunctions.push(`${relativePath}:${lineNum} (${name})`);
    out.reports.push(`Empty function body: ${relativePath}:${lineNum} — "${name}" does nothing`);
  }
}

function reportUnreachable({ relativePath, code }: ScannedFile, suppressed: Set<number>, out: DeadCodeAuditResult): void {
  for (const lineNum of findUnreachableLines(code.split("\n"))) {
    if (suppressed.has(lineNum)) continue;
    out.unreachableBranches.push(`${relativePath}:${lineNum}`);
    out.reports.push(`Unreachable code: ${relativePath}:${lineNum} — statement follows return/throw/break/continue in the same block`);
  }
}

/** The identifiers that occur more than once in `content`. */
function repeatedIdentifiers(content: string): ReadonlySet<string> {
  const once = new Set<string>();
  const repeated = new Set<string>();
  for (const [name] of content.matchAll(IDENTIFIER_REGEX)) {
    if (once.has(name)) repeated.add(name);
    else once.add(name);
  }
  return repeated;
}

/**
 * Whether an exported name is accounted for: type-only exports that the file itself still uses are
 * part of the signature of its other declarations (public API shape), and any other file mentioning
 * the name counts as a consumer.
 */
function isExportUsed(
  file: ScannedFile,
  exportKind: string | undefined,
  exportedName: string,
  filesByIdentifier: Map<string, Set<string>>,
  repeated: () => ReadonlySet<string>
): boolean {
  if ((exportKind === "interface" || exportKind === "type") && repeated().has(exportedName)) {
    return true;
  }
  const files = filesByIdentifier.get(exportedName);
  if (files === undefined) return false;
  // More than one file mentions the name, so at least one of them is not the exporting file.
  return files.size > 1 || !files.has(file.path);
}

/** Whether the declaration starting at `index` has a decorator (`@Name` or `@Name(...)`) in front of it. */
function isDecorated(code: string, index: number): boolean {
  let end = index - 1;
  while (end >= 0 && /\s/.test(code.charAt(end))) end -= 1;
  if (code.charAt(end) === ")") {
    let depth = 0;
    for (; end >= 0; end -= 1) {
      if (code.charAt(end) === ")") depth += 1;
      else if (code.charAt(end) === "(") depth -= 1;
      if (depth === 0) break;
    }
    end -= 1;
  }
  let start = end;
  while (start >= 0 && /[\w$.]/.test(code.charAt(start))) start -= 1;
  return start < end && code.charAt(start) === "@";
}

function findUnusedExports(
  file: ScannedFile,
  lineAt: LineLocator,
  filesByIdentifier: Map<string, Set<string>>
): Array<{ name: string; line: number }> {
  const unused: Array<{ name: string; line: number }> = [];
  const exportRegex = /export\s+(?:async\s+)?(function|class|const|interface|type)\s+([A-Za-z_$][\w$]*)/g;
  // Collected once: a search per export is quadratic on a file with thousands of them.
  const defaults = new Set([...file.code.matchAll(/export\s+default\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]));
  let repeated: ReadonlySet<string> | undefined;
  const repeatedNames = (): ReadonlySet<string> => (repeated ??= repeatedIdentifiers(file.content));
  let match: RegExpExecArray | null;
  while ((match = exportRegex.exec(file.code)) !== null) {
    const exportedName = match[2];
    if (!exportedName || exportedName === "default") continue;
    // A class decorator can register the class (`@ExtraModel()`), and a default export publishes it under another name.
    if (isDecorated(file.code, match.index)) continue;
    if (defaults.has(exportedName)) continue;
    if (!isExportUsed(file, match[1], exportedName, filesByIdentifier, repeatedNames)) {
      unused.push({ name: exportedName, line: lineAt(match.index) });
    }
  }
  return unused;
}

/** One summary entry per file keeps unused-export noise from burying real findings. */
function reportUnusedExports(
  file: ScannedFile,
  lineAt: LineLocator,
  suppressed: Set<number>,
  publicFiles: Set<string>,
  filesByIdentifier: Map<string, Set<string>>,
  out: DeadCodeAuditResult
): void {
  const { relativePath } = file;
  if (isEntryOrBarrel(relativePath) || isFrameworkEntry(relativePath) || publicFiles.has(toPosix(relativePath))) return;
  const unusedInFile = findUnusedExports(file, lineAt, filesByIdentifier).filter((e) => !suppressed.has(e.line));
  const [first] = unusedInFile;
  if (!first) return;
  const names = unusedInFile.map((e) => e.name).join(", ");
  out.unusedExports.push(`${relativePath}:${first.line} (${names})`);
  out.reports.push(
    `Potentially unused export${unusedInFile.length > 1 ? "s" : ""}: ${relativePath}:${first.line} — ${unusedInFile.length} not imported anywhere else (${names})`
  );
}

function performDeadCodeAuditInternal(targetPath: string): DeadCodeAuditResult {
  const out: DeadCodeAuditResult = { isClean: true, reports: [], emptyFunctions: [], unreachableBranches: [], unusedExports: [] };

  // JSX text (`<p>return to the list</p>`, an apostrophe, `//`) is not code: blank it, keeping lines and offsets.
  const scannedFiles: ScannedFile[] = scanProjectFiles(targetPath, [...DEAD_CODE_RULE_ENABLED_EXTENSIONS]).map((file) => {
    const content = mayContainJsx(file.relativePath) ? blankJsxText(file.content) : file.content;
    return { ...file, content, code: maskLiteralsAndComments(content) };
  });
  const filesByIdentifier = indexIdentifiers(targetPath);
  const publicFiles = collectPublicFiles(targetPath, scannedFiles);

  for (const file of scannedFiles) {
    const suppressions = readSuppressions(file.content);
    if (suppressions.wholeFile) continue;
    // One line table per file, built on the first finding that needs a line number.
    const lineAt = createLazyLineLocator(file.content);
    if (ruleAppliesTo(DEAD_CODE_RULE_EXTENSIONS.EMPTY_FUNCTION, file.relativePath)) reportEmptyFunctions(file, lineAt, suppressions.lines, out);
    if (ruleAppliesTo(DEAD_CODE_RULE_EXTENSIONS.UNREACHABLE_CODE, file.relativePath)) reportUnreachable(file, suppressions.lines, out);
    if (ruleAppliesTo(DEAD_CODE_RULE_EXTENSIONS.UNUSED_EXPORT, file.relativePath)) {
      reportUnusedExports(file, lineAt, suppressions.lines, publicFiles, filesByIdentifier, out);
    }
  }

  out.isClean = out.reports.length === 0;
  return out;
}

export { performDeadCodeAuditInternal as performDeadCodeAudit };

/** `src/a.ts:12 (name)` or `src/a.ts:12`: the path, then the line. */
const SUMMARY_POSITION = /^(.+?):(\d+)(?: \(|$)/;

function locationOf(summary: string): { file: string; line: number } | undefined {
  const [, file, line] = SUMMARY_POSITION.exec(summary) ?? [];
  return file === undefined ? undefined : { file, line: Number(line) };
}

/**
 * Dead code guard class.
 * Detects empty functions, unreachable branches and unused exports.
 * Severity levels used: warning.
 */
export class DeadCodeGuard extends BaseGuard {
  private targetPath: string;

  constructor(targetPath: string, context?: AuditContext) {
    super("dead-code-guard", context);
    this.targetPath = targetPath;
  }

  async execute(): Promise<AuditResult> {
    const result = performDeadCodeAuditInternal(this.targetPath);
    const issues: AuditIssue[] = [];

    for (const emptyFunc of result.emptyFunctions) {
      issues.push(
        this.createIssue(
          "EMPTY_FUNCTION",
          "warning",
          "Empty Function Detected",
          `Dead code detected: ${emptyFunc}`,
          locationOf(emptyFunc),
          "Remove unused functions or add implementation",
          ["dead-code", "code-quality"]
        )
      );
    }

    for (const unreachable of result.unreachableBranches) {
      issues.push(
        this.createIssue(
          "UNREACHABLE_CODE",
          "warning",
          "Unreachable Code",
          `Code after control flow statement: ${unreachable}`,
          locationOf(unreachable),
          "Remove or refactor unreachable code paths",
          ["dead-code", "control-flow"]
        )
      );
    }

    for (const unused of result.unusedExports) {
      issues.push(
        this.createIssue(
          "UNUSED_EXPORT",
          "info",
          "Potentially Unused Export",
          `Export not used elsewhere: ${unused}`,
          locationOf(unused),
          "If the file uses it itself, remove only the `export` keyword; delete the code only when nothing uses it",
          ["dead-code", "exports"]
        )
      );
    }

    const status = result.isClean ? "ok" : "warning";
    return this.createResult(
      status,
      issues,
      status === "ok"
        ? "✅ No dead code detected"
        : `⚠️ Found ${result.reports.length} potential dead code issues`
    );
  }
}