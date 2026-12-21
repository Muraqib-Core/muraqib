import type { AuditIssue, AuditResult } from "./types.js";

/** Severity level accepted by `--fail-on`, from the most to the least severe. */
export type FailOnLevel = AuditIssue["severity"];

/** The accepted `--fail-on` values, most severe first (`critical` > `error` > `warning` > `info`). */
export const FAIL_ON_LEVELS: readonly FailOnLevel[] = ["critical", "error", "warning", "info"];

/** The level used when nothing is asked for: critical and error findings fail the run. */
export const DEFAULT_FAIL_ON: FailOnLevel = "error";

/**
 * Whether a value is one of {@link FAIL_ON_LEVELS}.
 *
 * @param value - Any value, typically a command-line argument
 * @returns True when `value` is a valid level
 */
export function isFailOnLevel(value: unknown): value is FailOnLevel {
  return FAIL_ON_LEVELS.some((level) => level === value);
}

/** Whether a finding of `severity` is at or above `level`. */
export function meetsFailOn(severity: AuditIssue["severity"], level: FailOnLevel): boolean {
  return FAIL_ON_LEVELS.indexOf(severity) <= FAIL_ON_LEVELS.indexOf(level);
}

/**
 * Combine `--fail-on` with the legacy `--fail-on-warning` switch. When both are given the stricter one
 * (the lower severity) wins, so adding `--fail-on-warning` never relaxes a gate.
 *
 * @param failOn - Level from `--fail-on`; the default ({@link DEFAULT_FAIL_ON}) when omitted
 * @param failOnWarning - The legacy boolean switch
 * @returns The effective level
 */
export function resolveFailOn(failOn?: FailOnLevel, failOnWarning?: boolean): FailOnLevel {
  const level = failOn ?? DEFAULT_FAIL_ON;
  if (failOnWarning !== true) return level;
  return FAIL_ON_LEVELS.indexOf(level) >= FAIL_ON_LEVELS.indexOf("warning") ? level : "warning";
}

/**
 * Compute the process exit code for a set of audit results.
 *
 * - `3`: a scanner failed (`scan.exitCode === 3`); takes precedence over everything.
 * - `1`: blocking findings: scan flags (`hasBlockingIssues` / `exitCode === 1`), or any issue whose severity
 *   is at or above `failOn`. A crashed guard emits a `GUARD_ERROR` (severity error) issue, so it fails at the
 *   default level and stricter ones.
 * - `0`: otherwise.
 *
 * @param results - Results of the audit modules
 * @param failOn - Lowest severity that fails the run (default `error`). A boolean is the legacy
 *   `failOnWarning` argument: `true` means `warning`, `false` the default.
 * @returns The exit code
 */
export function auditExitCode(results: readonly AuditResult[], failOn: FailOnLevel | boolean = DEFAULT_FAIL_ON): 0 | 1 | 3 {
  const level: FailOnLevel = typeof failOn === "boolean" ? resolveFailOn(undefined, failOn) : failOn;
  if (results.some((result) => result.scan?.exitCode === 3)) return 3;
  const blocking = results.some((result) =>
    result.scan?.hasBlockingIssues || result.scan?.exitCode === 1 || result.issues.some((issue) => meetsFailOn(issue.severity, level))
  );
  return blocking ? 1 : 0;
}
