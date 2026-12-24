import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { parseArgs } from "../../../src/cli/args.js";
import { formatReport } from "../../../src/cli/formatters.js";
import type { AuditReport } from "../../../src/cli/types.js";

interface SarifResult {
  ruleId: string;
  ruleIndex: number;
  level: string;
  kind?: string;
  message: { text: string };
  locations: Array<{ physicalLocation: { artifactLocation: { uri: string; uriBaseId?: string }; region?: { startLine: number; startColumn?: number } } }>;
}
interface SarifLog {
  version: string;
  runs: Array<{
    tool: { driver: { name: string; rules: Array<{ id: string; properties?: { tags: string[] } }> } };
    invocations: Array<{ executionSuccessful: boolean }>;
    originalUriBaseIds: Record<string, { uri: string }>;
    results: SarifResult[];
  }>;
}

const issue = (code: string, severity: string, location?: object): object => ({ code, severity, title: `${code} title`, message: `${code} message`, tags: [], location });
const run = (issues: unknown, extra: Partial<AuditReport> = {}): SarifLog["runs"][number] => {
  const report = { timestamp: 0, projectRoot: "/proj", summary: { total: 0, critical: 0, error: 0, warning: 0, info: 0 }, modules: { m: { issues } }, ...extra } as AuditReport;
  const log = JSON.parse(formatReport(report, "sarif")) as SarifLog;
  expect(log.version).toBe("2.1.0");
  expect(log.runs).toHaveLength(1);
  return log.runs[0] as SarifLog["runs"][number];
};

describe("SARIF output", () => {
  test("--format sarif is accepted", () => {
    expect(parseArgs(["--format", "sarif"]).format).toBe("sarif");
  });

  test("writes one result per issue with its rule, level and place", () => {
    const { results, tool } = run([issue("SEC_SQL_CONCAT", "warning", { file: "src/a b#1.ts", line: 4, column: 2 }), issue("X", "critical", { file: "src\\win.ts" }), issue("X", "info")]);
    expect(results.map((r) => [r.ruleId, r.ruleIndex, r.level])).toEqual([["SEC_SQL_CONCAT", 0, "warning"], ["X", 1, "error"], ["X", 1, "note"]]);
    expect(results[0]?.locations[0]?.physicalLocation).toEqual({ artifactLocation: { uri: "src/a%20b%231.ts", uriBaseId: "PROJECTROOT" }, region: { startLine: 4, startColumn: 2 } });
    expect(results[1]?.locations[0]?.physicalLocation).toEqual({ artifactLocation: { uri: "src/win.ts", uriBaseId: "PROJECTROOT" } });
    expect(results[2]?.locations).toEqual([]);
    expect(tool.driver.rules.map((rule) => rule.id)).toEqual(["SEC_SQL_CONCAT", "X"]);
  });

  test("names the CWE of a code that has one, and none otherwise", () => {
    const { rules } = run([issue("SEC_SQL_CONCAT", "warning"), issue("SEC_SQL_INJECTION", "warning"), issue("SEC_EVAL_INPUT", "error"), issue("SOME_OTHER_CODE", "warning")]).tool.driver;
    expect(rules.map((rule) => rule.properties?.tags.at(-1))).toEqual(["external/cwe/cwe-089", "external/cwe/cwe-089", "external/cwe/cwe-095", undefined]);
  });

  test("paths are relative to the project root; a file outside it keeps its full address", () => {
    const { originalUriBaseIds, results } = run([issue("A", "error", { file: resolve("/proj/src/a.ts"), line: 1 }), issue("A", "error", { file: resolve("/other/b.ts"), line: 1 })]);
    expect(originalUriBaseIds["PROJECTROOT"]?.uri).toBe(`${pathToFileURL(resolve("/proj")).href}/`);
    expect(results[0]?.locations[0]?.physicalLocation.artifactLocation).toEqual({ uri: "src/a.ts", uriBaseId: "PROJECTROOT" });
    expect(results[1]?.locations[0]?.physicalLocation.artifactLocation).toEqual({ uri: pathToFileURL(resolve("/other/b.ts")).href });
  });

  test("an incomplete audit is not reported as successful, and a skipped check is not a finding", () => {
    expect(run([]).invocations).toEqual([{ executionSuccessful: true }]);
    expect(run([issue("GUARD_ERROR", "error")]).invocations).toEqual([{ executionSuccessful: false }]);
    expect(run([], { exitCode: 3 }).invocations).toEqual([{ executionSuccessful: false }]);
    expect(run([issue("CHECK_SKIPPED", "info")]).results[0]).toMatchObject({ kind: "notApplicable", level: "none" });
  });

  test("ignores modules without issues and malformed entries", () => {
    expect(run([null, { code: 1 }, { ...issue("A", "fatal") }]).results).toEqual([]);
    expect(run(undefined, { modules: { "ai-advisory": { advisory: "x" }, broken: null } }).results).toEqual([]);
  });
});
