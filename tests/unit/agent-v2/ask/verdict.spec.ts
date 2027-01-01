import { describe, expect, test } from "vitest";
import { judge } from "../../../../src/agent-v2/ask/verdict.js";
import type { FixChecks } from "../../../../src/agent-v2/fix/layers.js";
import type { FixOutcome } from "../../../../src/agent-v2/fix/session.js";
import { fixOf } from "../fix/helpers.js";

const ok = { status: "ok" as const };
const ALL: FixChecks = { audit: ok, tsc: ok, lint: ok, tests: ok };
const applied = (checks: Partial<FixChecks> = {}): FixOutcome => ({ fix: fixOf(), status: "applied", checks: { ...ALL, ...checks } });

describe("the verdict comes from the checks", () => {
  test("verified only with audit, tsc, tests and a final audit", () => {
    expect(judge({ outcome: applied(), stillReported: false }).state).toBe("verified");
  });

  test.each(["audit", "tsc", "tests"] as const)("a skipped %s layer is not a pass", (layer) => {
    const verdict = judge({ outcome: applied({ [layer]: { status: "skipped", reason: "nothing to run" } }), stillReported: false });
    expect(verdict.state).toBe("unverified");
    expect(verdict.reasons.join()).toContain("nothing to run");
  });

  test("a skipped lint does not block, and is said", () => {
    const verdict = judge({ outcome: applied({ lint: { status: "skipped", reason: "no linter found" } }), stillReported: false });
    expect(verdict.state).toBe("verified");
    expect(verdict.reasons.join()).toContain("lint did not run");
  });

  test("a final audit that could not run is not a pass", () => {
    expect(judge({ outcome: applied(), stillReported: undefined }).state).toBe("unverified");
  });

  test.each([
    ["nothing applied", { outcome: undefined, stillReported: false }],
    ["declined", { outcome: { fix: fixOf(), status: "declined" as const }, stillReported: false }],
    ["still reported", { outcome: applied(), stillReported: true }],
    ["failing tests", { outcome: applied(), stillReported: false, testGate: { state: "failed" as const, runs: 2, durationMs: 1 } }],
    ["a failed layer", { outcome: applied({ lint: { status: "failed" } }), stillReported: false }],
  ])("not fixed: %s", (_name, evidence) => {
    expect(judge(evidence).state).toBe("not-fixed");
  });
});
