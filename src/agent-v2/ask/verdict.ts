import type { FixChecks } from "../fix/layers.js";
import type { FixOutcome } from "../fix/session.js";
import type { FinalChecks } from "./final-check.js";

/** The only three things the agent may say about a finding. */
export type VerdictState = "verified" | "not-fixed" | "unverified";

/** What the code concluded about one finding. */
export interface Verdict {
  state: VerdictState;
  reasons: string[];
}

/** What the verdict is judged from. Nothing here comes from the model. */
export interface Evidence {
  /** The outcome of the apply run; `undefined` when nothing was applied. */
  outcome: FixOutcome | undefined;
  /** The compiler and the tests on the project as it is now. */
  final?: FinalChecks | undefined;
  /** True when a run of the tests passed before a fix and failed after it. */
  testsBrokeByFix?: boolean | undefined;
  /** True when a file the fix wrote no longer holds what the agent last wrote. */
  changedSince?: boolean | undefined;
  /** Whether the final audit still reports the finding; `undefined` when that audit could not run. */
  stillReported: boolean | undefined;
}

/** Everything `verified` needs that was not shown. */
function notProven(evidence: Evidence, checks: FixChecks): string[] {
  const missing: string[] = [];
  if (checks.audit.status !== "ok") missing.push(`audit did not run: ${checks.audit.reason ?? "no reason given"}`);
  for (const name of ["tsc", "tests"] as const) {
    const result = evidence.final?.[name];
    if (result === undefined) missing.push(`${name} did not run`);
    else if (result.status !== "ok") missing.push(result.status === "failed" ? (result.reason ?? `${name} fails`) : `${name} did not run: ${result.reason ?? "no reason given"}`);
  }
  if (evidence.changedSince === true) missing.push("the file was changed after the fix was written");
  if (evidence.stillReported === undefined) missing.push("the final audit could not run");
  return missing;
}

/**
 * `verified` needs all of: the fix applied and still in place, the finding gone in a final audit, and on the project
 * as it is now `tsc` with no error over the changed file and the tests exiting 0. A check that did not run never
 * counts as a pass.
 *
 * @param evidence - What the run measured
 * @returns The state and why
 */
export function judge(evidence: Evidence): Verdict {
  const { outcome, final, stillReported } = evidence;
  if (outcome === undefined) return notFixed("no fix was applied");
  if (outcome.status !== "applied") return notFixed(outcome.note ?? `the fix was ${outcome.status}`);
  if (stillReported === true) return notFixed("the final audit still reports it");
  if (final?.tests.status === "failed" && evidence.testsBrokeByFix === true) return notFixed(`the tests passed before the fixes and fail now; the change is still in the working tree`);
  const checks = outcome.checks;
  if (checks === undefined) return { state: "unverified", reasons: ["the change was written, but no verification result was recorded"] };
  const failed = Object.entries(checks).filter(([name, result]) => name !== "tests" && result.status === "failed");
  if (failed.length > 0) return { state: "not-fixed", reasons: failed.map(([name, result]) => `${name} failed: ${result.reason ?? "no reason given"}`) };
  const missing = notProven(evidence, checks);
  if (missing.length > 0) return { state: "unverified", reasons: missing };
  const notes = checks.lint.status === "skipped" ? [`lint did not run: ${checks.lint.reason ?? "no reason given"}`] : [];
  return { state: "verified", reasons: ["the audit no longer reports it, tsc reports no error and `npm test` exited 0", ...notes] };
}

function notFixed(reason: string): Verdict {
  return { state: "not-fixed", reasons: [reason] };
}
