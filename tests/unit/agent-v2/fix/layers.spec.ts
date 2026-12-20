import { describe, expect, test } from "vitest";
import { acceptanceWord, checksLine, checksLines, fullyVerified, notCheckedLines, testGateLine, type FixChecks } from "../../../../src/agent-v2/fix/layers.js";

const ok = { status: "ok" } as const;
const all: FixChecks = { audit: ok, tsc: ok, lint: ok, tests: ok };

describe("verification layers wording", () => {
  test("a fix checked by every layer is the only one that is called verified", () => {
    expect(fullyVerified(all)).toBe(true);
    expect(acceptanceWord(all)).toBe("verified");
    expect(acceptanceWord({ ...all, tests: { status: "skipped", reason: "no test script" } })).toBe("accepted");
    expect(acceptanceWord({ ...all, lint: { status: "failed", reason: "worse" } })).toBe("accepted");
    expect(acceptanceWord(undefined)).toBe("accepted");
  });

  test("the checked line names every layer and the reason of each skipped one", () => {
    const checks: FixChecks = { audit: ok, tsc: ok, lint: ok, tests: { status: "skipped", reason: "no test script" } };
    expect(checksLine(checks)).toBe("checked: audit ok, tsc ok, lint ok, tests skipped (no test script)");
    expect(notCheckedLines(checks)).toEqual(["not checked: tests (no test script)"]);
    expect(checksLines(checks)).toEqual([checksLine(checks), "not checked: tests (no test script)"]);
  });

  test("a fully checked fix has no not-checked line, and a missing reason is said so", () => {
    expect(notCheckedLines(all)).toEqual([]);
    expect(checksLines(all)).toEqual(["checked: audit ok, tsc ok, lint ok, tests ok"]);
    expect(notCheckedLines({ ...all, tsc: { status: "skipped" } })).toEqual(["not checked: tsc (no reason given)"]);
    expect(checksLines(undefined)).toEqual([]);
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
