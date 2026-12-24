import { describe, expect, test } from "vitest";
import { acceptanceWord, checksLine, fullyVerified, notCheckedSummary, testGateLine, type FixChecks } from "../../../../src/agent-v2/fix/layers.js";

const ok = { status: "ok" } as const;
const all: FixChecks = { audit: ok, tsc: ok, lint: ok, tests: ok };

describe("verification layers wording", () => {
  test("a fix checked by every layer is the only one that is called verified", () => {
    expect(fullyVerified(all)).toBe(true);
    expect(acceptanceWord(all)).toBe("verified");
    expect(acceptanceWord({ ...all, tests: { status: "skipped", reason: "no test script" } })).toBe("accepted");
    expect(acceptanceWord({ ...all, lint: { status: "failed", reason: "worse" } })).toBe("accepted");
    expect(acceptanceWord(undefined)).toBe("accepted");
    const skipped = { status: "skipped" as const };
    const auditOnlyChecks = { ...all, tsc: skipped, lint: skipped, tests: skipped };
    expect(acceptanceWord(auditOnlyChecks)).toBe("accepted, re-audit only");
    expect(checksLine(auditOnlyChecks)).toContain("only checked by re-audit: not type-checked, linted or tested");
  });

  test("the checked line names every layer and the reason of each skipped one", () => {
    const checks: FixChecks = { audit: ok, tsc: ok, lint: ok, tests: { status: "skipped", reason: "no test script" } };
    expect(checksLine(checks)).toBe("checked: audit ok, tsc ok, lint ok, tests skipped (no test script)");
    expect(checksLine({ ...all, tsc: { status: "skipped" } })).toContain("tsc skipped");
  });

  test("not-checked lines are grouped once per layer and reason, with how many fixes they concern", () => {
    const noTests: FixChecks = { ...all, tests: { status: "skipped", reason: "no test script" } };
    const noTsc: FixChecks = { ...noTests, tsc: { status: "skipped", reason: "no tsconfig.json" } };
    expect(notCheckedSummary([noTests, noTsc, undefined])).toEqual([
      "not checked: tsc (no tsconfig.json) [1 of 2 fixes]",
      "not checked: tests (no test script) [2 of 2 fixes]",
    ]);
    expect(notCheckedSummary([noTests])).toEqual(["not checked: tests (no test script) [1 of 1 fix]"]);
    expect(notCheckedSummary([all])).toEqual([]);
    expect(notCheckedSummary([{ ...all, lint: { status: "skipped" } }])).toEqual(["not checked: lint (no reason given) [1 of 1 fix]"]);
  });

  test("a failed layer is shown as FAILED", () => {
    expect(checksLine({ ...all, tests: { status: "failed", reason: "exit 1" } })).toContain("tests FAILED (exit 1)");
  });
});

describe("testGateLine", () => {
  test("says what ran and what it cost, or why nothing ran", () => {
    expect(testGateLine({ state: "ok", command: "npm test", runs: 2, durationMs: 14_250, timeoutMs: 300_000 })).toBe("tests: npm test passed before and after the kept fixes (2 runs, 14.3s, limit 300s each)");
    expect(testGateLine({ state: "failed", reason: "npm test fails", runs: 2, durationMs: 1000 })).toBe("tests: FAILED - npm test fails (2 runs, 1.0s)");
    expect(testGateLine({ state: "skipped", reason: "no test script in package.json", runs: 0, durationMs: 0 })).toBe("tests: not run (no test script in package.json)");
    expect(testGateLine({ state: "skipped", reason: "already failing", runs: 1, durationMs: 500 })).toBe("tests: not run (already failing) (1 run, 0.5s)");
    expect(testGateLine({ state: "failed", runs: 1, durationMs: 0 })).toContain("the tests fail");
    expect(testGateLine({ state: "skipped", runs: 0, durationMs: 0 })).toContain("no reason given");
  });
});
