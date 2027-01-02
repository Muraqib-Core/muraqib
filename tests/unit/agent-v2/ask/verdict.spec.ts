import { describe, expect, test } from "vitest";
import { judge } from "../../../../src/agent-v2/ask/verdict.js";
import type { FixChecks } from "../../../../src/agent-v2/fix/layers.js";
import type { FixOutcome } from "../../../../src/agent-v2/fix/session.js";
import { fixOf } from "../fix/helpers.js";

const ok = { status: "ok" as const };
const ALL: FixChecks = { audit: ok, tsc: ok, lint: ok, tests: ok };
const FINAL = { tsc: ok, tests: ok };
const applied = (checks: Partial<FixChecks> = {}): FixOutcome => ({ fix: fixOf(), status: "applied", checks: { ...ALL, ...checks } });

describe("the verdict comes from the checks", () => {
  test("verified only with audit, tsc, tests and a final audit", () => {
    expect(judge({ outcome: applied(), final: FINAL, stillReported: false }).state).toBe("verified");
  });

  test.each(["tsc", "tests"] as const)("a skipped or failed final %s check is not a pass", (name) => {
    for (const status of ["skipped", "failed"] as const) {
      const verdict = judge({ outcome: applied(), final: { ...FINAL, [name]: { status, reason: "nothing to run" } }, stillReported: false });
      expect(verdict.state).toBe("unverified");
      expect(verdict.reasons.join()).toContain("nothing to run");
    }
  });

  test("without an audit layer, without final checks or with a changed file nothing is verified", () => {
    expect(judge({ outcome: applied({ audit: { status: "skipped" } }), final: FINAL, stillReported: false }).state).toBe("unverified");
    expect(judge({ outcome: applied(), stillReported: false }).state).toBe("unverified");
    expect(judge({ outcome: applied(), final: FINAL, changedSince: true, stillReported: false }).state).toBe("unverified");
    expect(judge({ outcome: { fix: fixOf(), status: "applied" }, final: FINAL, stillReported: false }).state).toBe("unverified");
  });

  test("a skipped lint does not block, and is said", () => {
    const verdict = judge({ outcome: applied({ lint: { status: "skipped", reason: "no linter found" } }), final: FINAL, stillReported: false });
    expect(verdict.state).toBe("verified");
    expect(verdict.reasons.join()).toContain("lint did not run");
  });

  test("a final audit that could not run is not a pass", () => {
    expect(judge({ outcome: applied(), final: FINAL, stillReported: undefined }).state).toBe("unverified");
  });

  test.each([
    ["nothing applied", { outcome: undefined, stillReported: false }],
    ["declined", { outcome: { fix: fixOf(), status: "declined" as const }, stillReported: false }],
    ["still reported", { outcome: applied(), stillReported: true }],
    ["tests broken by the fix", { outcome: applied(), stillReported: false, testsBrokeByFix: true, final: { ...FINAL, tests: { status: "failed" as const } } }],
    ["a failed layer", { outcome: applied({ lint: { status: "failed" } }), stillReported: false }],
  ])("not fixed: %s", (_name, evidence) => {
    expect(judge(evidence).state).toBe("not-fixed");
  });
});
