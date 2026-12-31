import { createHash } from "node:crypto";
import { legacyDeprecatedApiMessage } from "../core/deprecated-apis.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { statusForIssues } from "../core/base-guard.js";
import { HIDDEN_VALUE } from "../core/secret-detector.js";
import type { AuditIssue, AuditResult } from "../core/types.js";
import { assertWriteStaysInside } from "../shared/fs-safe.js";

/** Default baseline file name, resolved against the project root. */
export const DEFAULT_BASELINE_FILE = ".muraqib-baseline.json";

/** Length of the hex fingerprint kept in the file. */
const FINGERPRINT_LENGTH = 16;

/** Indentation of the baseline file, so it diffs line by line. */
const JSON_INDENT = 2;

/** Finding levels that block a scan-layer run: `build` blocks on critical and high, `prod` also on medium. */
const BLOCKING_LEVELS: Readonly<Record<"build" | "prod", ReadonlySet<string>>> = {
  build: new Set(["critical", "high"]),
  prod: new Set(["critical", "high", "medium"]),
};

/** Exit code of a scan-layer run whose scanner failed; it is never changed by a baseline. */
const SCANNER_FAILED_EXIT = 3;

/** Version of the baseline file format. */
export const BASELINE_VERSION = 1;

/** One accepted finding in the baseline file. Identical findings in the same file share an entry and a `count`. */
export interface BaselineEntry {
  /** Stable hash of module, code, file and message; never of the line number. */
  fingerprint: string;
  module: string;
  code: string;
  /** Project-relative path with `/` separators; empty for a finding without a location. */
  file: string;
  /** Message as it was when the baseline was written, kept so the file can be read by a person. */
  message: string;
  /** How many identical findings were accepted. */
  count: number;
  /**
   * Only for secret findings: hash of the text that holds the value. The message hides the value, so without
   * this a different value in the same file would be hidden. Absent in older files.
   */
  contentHash?: string;
}

/** The baseline file. */
export interface BaselineFile {
  version: typeof BASELINE_VERSION;
  entries: BaselineEntry[];
}

/** What the baseline did to a report. */
export interface BaselinedSummary {
  /** Findings hidden because the baseline already accepts them. */
  issues: number;
  /** Accepted findings that no longer occur (fixed, or their file was removed). */
  resolved: number;
  /** True when this run wrote the baseline file from the current findings. */
  updated: boolean;
  /** Only with `--prune`: accepted findings dropped from the file because they no longer occur. */
  pruned?: number;
}

/** Where the baseline lives and whether this run writes it. */
export interface BaselineOptions {
  /** Path of the baseline file; relative paths are resolved against the project root. */
  path: string;
  /** Write the current findings to the file instead of reading it. */
  update: boolean;
  /** Drop the accepted findings that no longer occur from the file; never adds a finding. */
  prune?: boolean;
}

/**
 * Resolves the baseline path against the project root.
 *
 * @param projectRoot - Project root
 * @param path - Path as given on the command line
 * @returns Absolute path
 */
export function resolveBaselinePath(projectRoot: string, path: string): string {
  return isAbsolute(path) ? path : resolve(projectRoot, path);
}

/** Every backslash: `"src\\a.ts"` matches (one hit), `"src/a.ts"` does not. */
const BACKSLASH = /\\/g;

/** A leading `./`: `"./src/a.ts"` matches, `"src/./a.ts"` and `".env"` do not. */
const LEADING_DOT_SLASH = /^\.\//;

/** Project-relative path with forward slashes, so a baseline written on Windows matches on Linux. */
function normalizeFile(projectRoot: string, file: string | undefined): string {
  if (file === undefined || file === "") return "";
  const relativePath = isAbsolute(file) ? relative(projectRoot, file) : file;
  return relativePath.replace(BACKSLASH, "/").replace(LEADING_DOT_SLASH, "");
}

/** The words "line 42": `"at line 42"` matches, `"timeline 42"` and `"line x"` do not. */
const LINE_NUMBER = /\bline\s+\d+/gi;

/** A position after a file extension: `"a.ts:42:7"` matches (keeps `.ts`), `"a.ts"` and `"port:8080"` do not. */
const FILE_POSITION = /(\.[A-Za-z]+):\d+(?::\d+)?/g;

/** Message without the position parts that move when code above a finding changes (`line 42`, `file.ts:42:7`). */
function normalizeMessage(message: string): string {
  return message.replace(LINE_NUMBER, "line N").replace(FILE_POSITION, "$1");
}

/**
 * The message as releases up to 1.9.1 wrote it, so a committed baseline keeps matching after a message changed: the
 * regular expression of a deprecated API instead of its name, and `node_latest` for `node:latest`.
 */
function releasedMessage(issue: AuditIssue): string {
  if (issue.code === "DEPENDENCY_DEPRECATED_API") return legacyDeprecatedApiMessage(issue.message);
  if (issue.code === "IM-01" || issue.code === "IM-02") return issue.message.replace(/[:@]/g, "_");
  return issue.message;
}

/**
 * Stable identity of a finding. It uses the module, the code, the project-relative file and the message, but not
 * the line, so adding code above a known finding does not make it new.
 *
 * @param projectRoot - Project root, to make the file relative
 * @param module - Name of the module that reported the finding
 * @param issue - The finding
 * @returns A 16-character hex fingerprint
 */
export function fingerprintIssue(projectRoot: string, module: string, issue: AuditIssue): string {
  const file = normalizeFile(projectRoot, issue.location?.file);
  const message = releasedMessage(issue);
  return createHash("sha256")
    .update([module, issue.code, file, normalizeMessage(message)].join("\u0000"))
    .digest("hex")
    .slice(0, FINGERPRINT_LENGTH);
}

/** Lines a multi-line secret (a PEM block) is read over at most. */
const MAX_BLOCK_LINES = 100;

/** The first line of a PEM block: `-----BEGIN PRIVATE KEY-----` matches, `BEGIN transaction` does not. */
const PEM_BEGIN = /-----BEGIN [A-Z ]*KEY-----/;

/** The last line of a PEM block: `-----END PRIVATE KEY-----` matches, `END;` does not. */
const PEM_END = /-----END [A-Z ]*KEY-----/;

/** The text a secret finding points at: its line (the whole PEM block for a key), or the whole file without a line. */
function secretText(content: string, line: number | undefined): string {
  if (line === undefined) return content.replace(/\r\n/g, "\n");
  const lines = content.split(/\r?\n/);
  const first = lines[line - 1] ?? "";
  if (!PEM_BEGIN.test(first) || PEM_END.test(first)) return first.trim();
  const block = lines.slice(line - 1, line - 1 + MAX_BLOCK_LINES);
  const end = block.findIndex((text) => PEM_END.test(text));
  return block.slice(0, end === -1 ? block.length : end + 1).map((text) => text.trim()).join("\n");
}

/** The text a secret finding points at; undefined for other findings and for a file that cannot be read. */
function findingText(projectRoot: string, issue: AuditIssue): string | undefined {
  const file = issue.location?.file;
  if (!issue.code.includes("SECRET") || file === undefined || file === "") return undefined;
  try {
    return secretText(readFileSync(resolve(projectRoot, file), "utf8"), issue.location?.line);
  } catch {
    return undefined;
  }
}

/** Hash of the text a secret finding points at (see {@link findingText}). */
function contentHash(projectRoot: string, issue: AuditIssue): string | undefined {
  const text = findingText(projectRoot, issue);
  return text === undefined ? undefined : createHash("sha256").update(text).digest("hex").slice(0, FINGERPRINT_LENGTH);
}

/** What tells entries apart: the fingerprint, and for a secret the text that holds it. */
function entryKey(fingerprint: string, hash: string | undefined): string {
  return `${fingerprint}\u0000${hash ?? ""}`;
}

/** Findings that had no `location` in older releases, so older baselines recorded them without a file. */
const FORMERLY_UNLOCATED: ReadonlySet<string> = new Set(["EMPTY_FUNCTION", "UNREACHABLE_CODE", "UNUSED_EXPORT"]);

/** The fingerprint an older release gave this finding, when it differs from today's. */
function formerFingerprint(projectRoot: string, module: string, issue: AuditIssue): string | undefined {
  if (!FORMERLY_UNLOCATED.has(issue.code) || issue.location === undefined) return undefined;
  const unlocated: AuditIssue = { ...issue };
  delete unlocated.location;
  return fingerprintIssue(projectRoot, module, unlocated);
}

/** The masked value in an older message: up to two characters, stars, up to three characters. */
const FORMER_MASK = /\(([^*()\s]{0,2})(\*+)([^*]{0,3})\) at /;

/** Stars older releases wrote at most; a longer value had more characters than stars. */
const FORMER_MASK_LIMIT = 40;

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether an entry without a content hash is this secret finding, written when messages still showed the first two and
 * last three characters of the match: everything else in the message is the same, and the line holds such a text.
 */
function isFormerlyMasked(entry: BaselineEntry, message: string, text: string): boolean {
  const mask = FORMER_MASK.exec(entry.message);
  if (mask === null || entry.message.replace(FORMER_MASK, () => `(${HIDDEN_VALUE}) at `) !== message) return false;
  const [, start = "", stars = "", end = ""] = mask;
  const between = `.{${stars.length}${stars.length === FORMER_MASK_LIMIT ? "," : ""}}`;
  return new RegExp(`${escapeRegExp(start)}${between}${escapeRegExp(end)}`, "s").test(text);
}

/**
 * Entries that older releases wrote for this secret finding with another message. The hash of the line identifies the
 * same secret; an entry without a hash is compared with the line.
 */
function formerSecretEntries(projectRoot: string, module: string, issue: AuditIssue, entries: readonly BaselineEntry[]): BaselineEntry[] {
  const text = findingText(projectRoot, issue);
  if (text === undefined) return [];
  const hash = contentHash(projectRoot, issue);
  const file = normalizeFile(projectRoot, issue.location?.file);
  const message = normalizeMessage(issue.message);
  return entries.filter(
    (entry) =>
      entry.module === module && entry.code === issue.code && entry.file === file &&
      (entry.contentHash === undefined ? isFormerlyMasked(entry, message, text) : entry.contentHash === hash)
  );
}

/** The entry of a single finding, with a count of one. */
function toEntry(projectRoot: string, module: string, issue: AuditIssue): BaselineEntry {
  const hash = contentHash(projectRoot, issue);
  return {
    ...(hash === undefined ? {} : { contentHash: hash }),
    fingerprint: fingerprintIssue(projectRoot, module, issue),
    module,
    code: issue.code,
    file: normalizeFile(projectRoot, issue.location?.file),
    message: normalizeMessage(issue.message),
    count: 1,
  };
}

/**
 * Builds the baseline entries for the guard findings of a set of results.
 *
 * @param projectRoot - Project root
 * @param results - Results of every module
 * @returns Entries sorted by file, module, code and fingerprint, so the file diffs cleanly
 */
export function buildBaseline(projectRoot: string, results: readonly AuditResult[]): BaselineFile {
  const entries = results
    .flatMap((result) => result.issues.map((issue) => toEntry(projectRoot, result.module, issue)))
    .reduce((merged, entry) => {
      const key = entryKey(entry.fingerprint, entry.contentHash);
      const known = merged.get(key);
      return merged.set(key, known === undefined ? entry : { ...known, count: known.count + 1 });
    }, new Map<string, BaselineEntry>());
  const sorted = [...entries.values()].sort((a, b) =>
    a.file.localeCompare(b.file) || a.module.localeCompare(b.module) || a.code.localeCompare(b.code) || a.fingerprint.localeCompare(b.fingerprint) ||
    (a.contentHash ?? "").localeCompare(b.contentHash ?? "")
  );
  return { version: BASELINE_VERSION, entries: sorted };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEntry(value: unknown): value is BaselineEntry {
  return (
    isRecord(value) &&
    typeof value["fingerprint"] === "string" &&
    typeof value["module"] === "string" &&
    typeof value["code"] === "string" &&
    typeof value["file"] === "string" &&
    typeof value["message"] === "string" &&
    typeof value["count"] === "number" &&
    Number.isInteger(value["count"]) &&
    value["count"] > 0 &&
    (value["contentHash"] === undefined || typeof value["contentHash"] === "string")
  );
}

/**
 * Reads and validates a baseline file.
 *
 * @param path - Absolute path of the file
 * @returns The baseline
 * @throws Error when the file is missing, is not valid JSON, or does not have the baseline format
 */
export function readBaseline(path: string): BaselineFile {
  if (!existsSync(path)) {
    throw new Error(`Baseline file not found: ${path}. Create it with --update-baseline.`);
  }
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(`Baseline file is not valid JSON: ${path}. Recreate it with --update-baseline.`);
  }
  if (!isRecord(data) || data["version"] !== BASELINE_VERSION || !Array.isArray(data["entries"]) || !data["entries"].every(isEntry)) {
    throw new Error(`Baseline file has an unknown format (expected version ${BASELINE_VERSION}): ${path}. Recreate it with --update-baseline.`);
  }
  return { version: BASELINE_VERSION, entries: data["entries"] };
}

/**
 * Writes a baseline file, creating its folder when needed.
 *
 * @param projectRoot - Audited project; a link in it that leads outside is refused
 * @param path - Absolute path of the file
 * @param baseline - Baseline to write
 */
export function writeBaseline(projectRoot: string, path: string, baseline: BaselineFile): void {
  assertWriteStaysInside(projectRoot, path);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(baseline, null, JSON_INDENT)}\n`);
}

/**
 * Result with some findings removed. A guard result gets the status its remaining findings imply. A scan-layer
 * result gets its blocking policy applied again to what is left (`build` blocks on critical and high, `prod` also on
 * medium), so a run whose only blocking findings were accepted no longer exits `1`; a scanner failure (exit `3`)
 * stays.
 */
function withIssues(result: AuditResult, issues: AuditIssue[]): AuditResult {
  if (result.scan === undefined) return { ...result, issues, status: statusForIssues(issues) };
  const blocking = BLOCKING_LEVELS[result.scan.mode === "prod" ? "prod" : "build"];
  const hasBlockingIssues = issues.some((issue) => issue.level !== undefined && blocking.has(issue.level));
  const exitCode = result.scan.exitCode === SCANNER_FAILED_EXIT ? SCANNER_FAILED_EXIT : hasBlockingIssues ? 1 : 0;
  const status = result.status === "error" ? "error" : hasBlockingIssues ? "issues" : statusForIssues(issues);
  return { ...result, issues, status, scan: { ...result.scan, hasBlockingIssues, exitCode } };
}

/**
 * Hides the findings the baseline already accepts. For each fingerprint the first `count` findings (in the order
 * the module reported them) are hidden, so a finding added next to a known one is still reported. Guard and
 * scan-layer results are both covered (see {@link withIssues} for what a result gets after losing findings).
 *
 * @param projectRoot - Project root
 * @param results - Results of every module
 * @param baseline - The accepted findings
 * @returns The filtered results, how many findings were hidden or no longer occur, and the baseline without the
 *   accepted findings that no longer occur (what `--prune` writes)
 */
export function applyBaseline(
  projectRoot: string,
  results: readonly AuditResult[],
  baseline: BaselineFile
): { results: AuditResult[]; summary: Omit<BaselinedSummary, "updated" | "pruned">; pruned: BaselineFile } {
  const remaining = new Map(baseline.entries.map((entry) => [entryKey(entry.fingerprint, entry.contentHash), entry.count]));
  let hidden = 0;
  const take = (key: string): boolean => {
    const left = remaining.get(key) ?? 0;
    if (left <= 0) return false;
    remaining.set(key, left - 1);
    return true;
  };
  const filtered = results.map((result) => {
    const issues = result.issues.filter((issue) => {
      const fingerprint = fingerprintIssue(projectRoot, result.module, issue);
      const hash = contentHash(projectRoot, issue);
      // An entry written without a content hash (an older file) still accepts its finding.
      const former = formerFingerprint(projectRoot, result.module, issue);
      const accepted =
        (hash !== undefined && take(entryKey(fingerprint, hash))) ||
        take(entryKey(fingerprint, undefined)) ||
        (former !== undefined && take(entryKey(former, undefined))) ||
        formerSecretEntries(projectRoot, result.module, issue, baseline.entries).some((entry) => take(entryKey(entry.fingerprint, entry.contentHash)));
      if (accepted) hidden += 1;
      return !accepted;
    });
    return issues.length === result.issues.length ? result : withIssues(result, issues);
  });
  const resolved = [...remaining.values()].reduce((sum, left) => sum + left, 0);
  const kept = baseline.entries
    .map((entry) => ({ ...entry, count: entry.count - (remaining.get(entryKey(entry.fingerprint, entry.contentHash)) ?? 0) }))
    .filter((entry) => entry.count > 0);
  return { results: filtered, summary: { issues: hidden, resolved }, pruned: { version: BASELINE_VERSION, entries: kept } };
}
