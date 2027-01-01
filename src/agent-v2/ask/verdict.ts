import type { FixOutcome, TestGateInfo } from "../fix/session.js";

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
  testGate?: TestGateInfo | undefined;
  /** Whether the final audit still reports the finding; `undefined` when that audit could not run. */
  stillReported: boolean | undefined;
}

/**
 * `verified` needs all of: the fix applied, the finding gone in a final audit, `tsc` run and passed, the tests run
 * and passed, and no failed layer. A check that did not run never counts as a pass.
 *
 * @param evidence - What the run measured
 * @returns The state and why
 */
export function judge(evidence: Evidence): Verdict {
  const { outcome, testGate, stillReported } = evidence;
  if (outcome === undefined) return notFixed("no fix was applied");
  if (outcome.status !== "applied") return notFixed(outcome.note ?? `the fix was ${outcome.status}`);
  if (testGate?.state === "failed") return notFixed(`the tests fail with the fix applied (${testGate.reason ?? "no reason given"}); the change is still in the working tree`);
  if (stillReported === true) return notFixed("the final audit still reports it");
  const checks = outcome.checks;
  if (checks === undefined) return { state: "unverified", reasons: ["no verification result was recorded"] };
  const failed = Object.entries(checks).filter(([, result]) => result.status === "failed");
  if (failed.length > 0) return { state: "not-fixed", reasons: failed.map(([name, result]) => `${name} failed: ${result.reason ?? "no reason given"}`) };
  const missing = (["audit", "tsc", "tests"] as const).filter((name) => checks[name].status !== "ok").map((name) => `${name} did not run: ${checks[name].reason ?? "no reason given"}`);
  if (stillReported === undefined) missing.push("the final audit could not run");
  if (missing.length > 0) return { state: "unverified", reasons: missing };
  const notes = checks.lint.status === "skipped" ? [`lint did not run: ${checks.lint.reason ?? "no reason given"}`] : [];
  return { state: "verified", reasons: ["audit, tsc and tests passed", ...notes] };
}

function notFixed(reason: string): Verdict {
  return { state: "not-fixed", reasons: [reason] };
}
