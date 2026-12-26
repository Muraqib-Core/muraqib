/**
 * @file src/cli/module-status.ts
 * @description What happened to each audit module, in words a reader does not have to decode: it ran, it was skipped,
 * or it failed. The raw `status` of a guard result (`ok`, `issues`, `warning`, `error`) describes the findings, not the
 * run: `error` means "found something severe", not "crashed", and a module that only has info items still said `warning`.
 */
import { SKIPPED_ISSUE_CODE } from "../core/base-guard.js";
import { SEVERITY_PENALTY, CRITICAL_SCORE_CAP, TEST_CONTEXT_SCORE_FLOOR } from "../core/scorecard.js";

/** Whether a module did its work. */
export type ModuleRunState = "ran" | "skipped" | "failed";

/** The state of one module and a short, factual detail. */
export interface ModuleRunStatus {
  state: ModuleRunState;
  /** Number of findings the module reported (0 for skipped and failed modules). */
  findings: number;
  /** For example `no findings`, `3 findings: 1 critical, 2 info`, the reason a check was skipped, or why a guard failed. */
  detail: string;
}

/** Code of the issue a guard result carries when the guard itself crashed. */
const GUARD_ERROR_CODE = "GUARD_ERROR";

const SEVERITY_ORDER = ["critical", "error", "warning", "info"] as const;

interface LooseIssue {
  code?: unknown;
  severity?: unknown;
  message?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function issuesOf(data: unknown): LooseIssue[] {
  const issues = isRecord(data) ? data["issues"] : undefined;
  return Array.isArray(issues) ? issues.filter(isRecord) : [];
}

/** One line of text with no line breaks and a bounded length, for a detail taken from a message. */
function oneLine(value: unknown, fallback: string): string {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (text === "") return fallback;
  return text.length > 100 ? `${text.slice(0, 97)}...` : text;
}

function countDetail(issues: readonly LooseIssue[]): string {
  if (issues.length === 0) return "no findings";
  const counts = SEVERITY_ORDER.flatMap((severity) => {
    const count = issues.filter((issue) => issue.severity === severity).length;
    return count > 0 ? [`${count} ${severity}`] : [];
  });
  const noun = issues.length === 1 ? "finding" : "findings";
  return counts.length > 0 ? `${issues.length} ${noun}: ${counts.join(", ")}` : `${issues.length} ${noun}`;
}

/** The scan layer reports its own outcome: exit code 3 or a failed scanner is a failure, all scanners unavailable is a skip. */
function scanLayerState(data: unknown): ModuleRunStatus | undefined {
  const scan = isRecord(data) ? data["scan"] : undefined;
  if (!isRecord(scan)) return undefined;
  const coverage = Array.isArray(scan["scannerCoverage"]) ? scan["scannerCoverage"].filter(isRecord) : [];
  // A scanner runs once per app of a split project, so it can fail more than once.
  const failed = [...new Set(coverage.filter((entry) => entry["status"] === "failed").map((entry) => String(entry["scanner"] ?? "scanner")))];
  if (scan["exitCode"] === 3 || failed.length > 0) {
    return { state: "failed", findings: 0, detail: failed.length > 0 ? `scanner failed: ${failed.join(", ")}` : "a scanner failed" };
  }
  if (coverage.length > 0 && coverage.every((entry) => entry["status"] === "unavailable")) {
    return { state: "skipped", findings: 0, detail: "no scanner was available" };
  }
  return undefined;
}

/**
 * Classify one entry of `report.modules`.
 *
 * @param data - The module's guard result (loosely typed, third-party guards are possible)
 * @returns `failed` when the guard crashed (a `GUARD_ERROR` issue) or a scanner failed, `skipped` when the check
 *   reported that it could not run, otherwise `ran` with a count of its findings
 */
export function moduleRunStatus(data: unknown): ModuleRunStatus {
  if (!isRecord(data) || !Array.isArray(data["issues"])) return { state: "ran", findings: 0, detail: "not an audit module, no issue list" };
  const issues = issuesOf(data);
  const crash = issues.find((issue) => issue.code === GUARD_ERROR_CODE);
  if (crash !== undefined) return { state: "failed", findings: 0, detail: `guard crashed: ${oneLine(crash.message, "no message")}` };
  const scan = scanLayerState(data);
  if (scan !== undefined) return scan;
  const skip = issues.find((issue) => issue.code === SKIPPED_ISSUE_CODE);
  if (skip !== undefined) return { state: "skipped", findings: 0, detail: oneLine(skip.message, "nothing to check") };
  const real = issues.filter((issue) => issue.code !== SKIPPED_ISSUE_CODE);
  return { state: "ran", findings: real.length, detail: countDetail(real) };
}

/** How many modules are in each state. */
export function countModuleStates(modules: Readonly<Record<string, unknown>>): Record<ModuleRunState, number> {
  const counts: Record<ModuleRunState, number> = { ran: 0, skipped: 0, failed: 0 };
  for (const data of Object.values(modules)) {
    if (isRecord(data) && Array.isArray(data["issues"])) counts[moduleRunStatus(data).state] += 1;
  }
  return counts;
}

/**
 * The severity key printed in the text report: what each severity is called in this report, which score severity it
 * maps to, and what it costs. The numbers are the ones the scorecard uses (`SEVERITY_PENALTY`), not copies.
 */
export function severityKeyLines(): string[] {
  const row = (name: string, points: number, note: string): string => `  ${name.padEnd(17)}${String(points === 0 ? 0 : -points).padStart(4)}  ${note}`.trimEnd();
  return [
    "Severity key (points each finding takes off the 0-100 score of --report)",
    row("critical", SEVERITY_PENALTY.critical, `and the score cannot exceed ${CRITICAL_SCORE_CAP} while one exists in production code`),
    row("error (high)", SEVERITY_PENALTY.high, ""),
    row("warning (medium)", SEVERITY_PENALTY.medium, ""),
    row("low", SEVERITY_PENALTY.low, "scan layer only (--osv, --docker)"),
    row("info", 0, "listed, never scored"),
    `  Findings in tests, e2e/, seeds, fixtures, examples and docs together cost at most down to ${TEST_CONTEXT_SCORE_FLOOR}.`,
  ];
}
