/**
 * The data behind the HTML report: the modules and issues read defensively from a loosely typed {@link AuditReport},
 * their ordering and grouping, and the facts the PASS banner may truthfully claim.
 *
 * Nothing here produces markup; every number shown in the report is computed from the report, never hard-coded.
 */
import { formatSkippedLine } from "../utils/skipped-files.js";
import { scanMetadataOf } from "./scan-coverage.js";
import type { AuditReport } from "./types.js";

/** Guard severities, most severe first (the order of counters, chips and badges). */
export const HTML_SEVERITIES = ["critical", "error", "warning", "info"] as const;
export type HtmlSeverity = (typeof HTML_SEVERITIES)[number];

/** Findings of one code and severity in one module are grouped into one row once there are at least this many. */
export const GROUP_MIN = 3;

/** Rows of a module shown before "Show next / Show all" (when the page has JavaScript). */
export const FIRST_ROWS = 10;

/** One issue, read from a loosely typed module result. */
export interface HtmlIssue {
  id: number;
  module: string;
  code: string;
  severity: HtmlSeverity;
  title: string;
  message: string;
  file?: string;
  line?: number;
  recommendation?: string;
}

/** One row of a module: a single issue, or several issues that share a code and a severity. */
export type HtmlRow =
  | { kind: "issue"; issue: HtmlIssue }
  | { kind: "group"; code: string; severity: HtmlSeverity; members: HtmlIssue[] };

/** A module with its issues, severity counts and rows. */
export interface HtmlModule {
  name: string;
  message?: string;
  issues: HtmlIssue[];
  counts: Record<HtmlSeverity, number>;
  /** True when the module has a critical or error issue. */
  blocking: boolean;
  /** Most severe severity present, or `undefined` for a clean module. */
  worst: HtmlSeverity | undefined;
  rows: HtmlRow[];
}

/** What the report page is built from. */
export interface HtmlModel {
  /** Modules with critical/error issues first, then the others, each group in report order. */
  modules: HtmlModule[];
  /** Number of issues across all modules (the "Y" of "Showing X of Y"). */
  total: number;
  /** Critical and error issues, critical first. */
  blocking: HtmlIssue[];
  exitCode: 0 | 1 | 3;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function toSeverity(value: unknown): HtmlSeverity {
  return HTML_SEVERITIES.find((severity) => severity === value) ?? "info";
}

function readIssue(raw: unknown, module: string, id: number): HtmlIssue | undefined {
  if (!isRecord(raw)) return undefined;
  const location = isRecord(raw["location"]) ? raw["location"] : {};
  const file = str(location["file"]);
  const line = typeof location["line"] === "number" ? location["line"] : undefined;
  const code = str(raw["code"]);
  const title = str(raw["title"]);
  const message = str(raw["message"]);
  if (title === undefined && message === undefined && code === undefined) return undefined;
  const recommendation = str(raw["recommendation"]);
  return {
    id,
    module,
    code: code ?? "UNKNOWN",
    severity: toSeverity(raw["severity"]),
    title: title ?? code ?? "Untitled finding",
    message: message ?? "",
    ...(file !== undefined ? { file } : {}),
    ...(line !== undefined ? { line } : {}),
    ...(recommendation !== undefined && recommendation !== "" ? { recommendation } : {}),
  };
}

const rank = (severity: HtmlSeverity): number => HTML_SEVERITIES.indexOf(severity);

/** Count issues per severity. */
function countBySeverity(issues: readonly HtmlIssue[]): Record<HtmlSeverity, number> {
  const counts: Record<HtmlSeverity, number> = { critical: 0, error: 0, warning: 0, info: 0 };
  for (const issue of issues) counts[issue.severity] += 1;
  return counts;
}

/**
 * Builds the rows of a module: issues sorted by severity (then report order), with the issues that share a code and a
 * severity, when there are {@link GROUP_MIN} or more, folded into one group row placed where its first member was.
 * Every issue stays in exactly one row.
 */
export function buildRows(issues: readonly HtmlIssue[]): HtmlRow[] {
  const sorted = issues.map((issue, index) => ({ issue, index })).sort((a, b) => rank(a.issue.severity) - rank(b.issue.severity) || a.index - b.index);
  const byKey = new Map<string, HtmlIssue[]>();
  for (const { issue } of sorted) {
    const key = `${issue.severity}\u0000${issue.code}`;
    byKey.set(key, [...(byKey.get(key) ?? []), issue]);
  }
  const rows: HtmlRow[] = [];
  const emitted = new Set<string>();
  for (const { issue } of sorted) {
    const key = `${issue.severity}\u0000${issue.code}`;
    const members = byKey.get(key) ?? [issue];
    if (members.length < GROUP_MIN) {
      rows.push({ kind: "issue", issue });
    } else if (!emitted.has(key)) {
      emitted.add(key);
      rows.push({ kind: "group", code: issue.code, severity: issue.severity, members });
    }
  }
  return rows;
}

/** The report's own exit code, else the one derived from its summary (as the CLI does). */
export function resolveExitCode(report: AuditReport): 0 | 1 | 3 {
  if (report.exitCode !== undefined) return report.exitCode;
  return report.summary.critical > 0 || report.summary.error > 0 ? 1 : 0;
}

/**
 * Reads the report into the model the page is rendered from. Entries of `report.modules` that are not audit results
 * (the AI advisory) are skipped. Modules with a critical or error issue come first; the others keep report order.
 *
 * @param report - Report built by the CLI
 * @returns Modules, totals, blocking issues and exit code
 */
export function buildModel(report: AuditReport): HtmlModel {
  const modules: HtmlModule[] = [];
  let nextId = 1;
  for (const [name, data] of Object.entries(report.modules)) {
    if (!isRecord(data) || !Array.isArray(data["issues"])) continue;
    const issues: HtmlIssue[] = [];
    for (const raw of data["issues"] as unknown[]) {
      const issue = readIssue(raw, name, nextId);
      if (issue === undefined) continue;
      issues.push(issue);
      nextId += 1;
    }
    const counts = countBySeverity(issues);
    const message = str(data["message"]);
    modules.push({
      name,
      ...(message !== undefined && message !== "" ? { message } : {}),
      issues,
      counts,
      blocking: counts.critical + counts.error > 0,
      worst: HTML_SEVERITIES.find((severity) => counts[severity] > 0),
      rows: buildRows(issues),
    });
  }
  const ordered = [...modules.filter((module) => module.blocking), ...modules.filter((module) => !module.blocking)];
  const blocking = modules
    .flatMap((module) => module.issues)
    .filter((issue) => issue.severity === "critical" || issue.severity === "error")
    .sort((a, b) => rank(a.severity) - rank(b.severity) || a.id - b.id);
  return { modules: ordered, total: modules.reduce((sum, module) => sum + module.issues.length, 0), blocking, exitCode: resolveExitCode(report) };
}

/** What the PASS banner may claim about this run; each flag is true only when the report proves it. */
export interface PassFacts {
  /** Number of audit modules that ran (and are in the report). */
  modules: number;
  /** No module left project files unread, and no file was skipped. */
  allFilesAnalysed: boolean;
  /** The scan layer ran and every scanner reported `success`; `undefined` when it did not run. */
  scannersSucceeded: boolean | undefined;
}

/**
 * Derives the claims the PASS banner can make. "All files analysed" needs an empty not-analysed summary and no skipped
 * file; "all scanners succeeded" needs the scan layer to have run with every coverage entry `success`.
 */
export function passFacts(report: AuditReport, model: HtmlModel): PassFacts {
  const notAnalysed = Object.values(report.notAnalysed ?? {}).some((entry) => entry.files > 0 || Object.keys(entry.rulesNotApplied ?? {}).length > 0);
  const scan = scanMetadataOf(report);
  return {
    modules: model.modules.length,
    allFilesAnalysed: !notAnalysed && formatSkippedLine(report.skipped) === undefined,
    scannersSucceeded: scan === undefined ? undefined : scan.scannerCoverage.every((coverage) => coverage.status === "success"),
  };
}
