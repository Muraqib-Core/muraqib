import { describe, expect, test } from "vitest";
import { formatReport, formatText, INFO_SHOWN_PER_KIND } from "../../../src/cli/formatters.js";
import { countModuleStates, moduleRunStatus, severityKeyLines } from "../../../src/cli/module-status.js";
import { SEVERITY_PENALTY } from "../../../src/core/scorecard.js";
import { parseArgs } from "../../../src/cli/args.js";
import type { AuditReport } from "../../../src/cli/types.js";

const issue = (severity: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ code: "C", severity, title: "T", message: "m", ...extra });
const report = (modules: Record<string, unknown>): AuditReport =>
  ({ timestamp: 0, projectRoot: "/p", summary: { total: 0, critical: 0, error: 0, warning: 0, info: 0 }, modules }) as unknown as AuditReport;

describe("moduleRunStatus", () => {
  test("a module with no findings ran", () => {
    expect(moduleRunStatus({ status: "ok", issues: [] })).toEqual({ state: "ran", findings: 0, detail: "no findings" });
  });

  test("a module with findings ran and says how many of each severity, most severe first", () => {
    const status = moduleRunStatus({ status: "error", issues: [issue("info"), issue("critical"), issue("info"), issue("warning")] });
    expect(status).toEqual({ state: "ran", findings: 4, detail: "4 findings: 1 critical, 1 warning, 2 info" });
    expect(moduleRunStatus({ issues: [issue("error")] }).detail).toBe("1 finding: 1 error");
    expect(moduleRunStatus({ issues: [issue("weird")] }).detail).toBe("1 finding");
  });

  test("the raw status of the result does not decide: error with findings is still 'ran', an info-only 'warning' too", () => {
    expect(moduleRunStatus({ status: "error", issues: [issue("error")] }).state).toBe("ran");
    expect(moduleRunStatus({ status: "warning", issues: [issue("info")] }).state).toBe("ran");
  });

  test("a check that said it could not run is skipped, with its reason", () => {
    const status = moduleRunStatus({ status: "ok", issues: [issue("info", { code: "CHECK_SKIPPED", message: "No index.html found\n — nothing was measured" })] });
    expect(status).toEqual({ state: "skipped", findings: 0, detail: "No index.html found — nothing was measured" });
    expect(moduleRunStatus({ issues: [issue("info", { code: "CHECK_SKIPPED", message: undefined })] }).detail).toBe("nothing to check");
  });

  test("a guard that crashed is failed, with a bounded one-line reason", () => {
    const status = moduleRunStatus({ status: "error", issues: [issue("error", { code: "GUARD_ERROR", message: `boom\n${"x".repeat(300)}` })] });
    expect(status.state).toBe("failed");
    expect(status.detail.startsWith("guard crashed: boom xxx")).toBe(true);
    expect(status.detail.length).toBeLessThan(130);
    expect(moduleRunStatus({ issues: [issue("error", { code: "GUARD_ERROR", message: undefined })] }).detail).toBe("guard crashed: no message");
  });

  test("the scan layer: a failed scanner or exit code 3 is failed, all scanners unavailable is skipped, otherwise ran", () => {
    const scan = (coverage: unknown[], exitCode = 0): unknown => ({ issues: [], scan: { exitCode, scannerCoverage: coverage } });
    expect(moduleRunStatus(scan([{ scanner: "osv", status: "failed" }]))).toMatchObject({ state: "failed", detail: "scanner failed: osv" });
    expect(moduleRunStatus(scan([], 3))).toMatchObject({ state: "failed", detail: "a scanner failed" });
    expect(moduleRunStatus(scan([{ status: "failed" }]))).toMatchObject({ detail: "scanner failed: scanner" });
    expect(moduleRunStatus(scan([{ scanner: "docker", status: "unavailable" }]))).toMatchObject({ state: "skipped" });
    expect(moduleRunStatus(scan([{ scanner: "osv", status: "success" }])).state).toBe("ran");
    expect(moduleRunStatus({ issues: [], scan: "nope" }).state).toBe("ran");
  });

  test("something that is not a guard result is not counted as a module", () => {
    expect(moduleRunStatus("text").detail).toContain("not an audit module");
    expect(moduleRunStatus({ advisory: "x" }).detail).toContain("not an audit module");
    expect(countModuleStates({ a: { issues: [] }, b: { issues: [issue("info", { code: "CHECK_SKIPPED" })] }, c: { issues: [issue("error", { code: "GUARD_ERROR" })] }, "ai-advisory": { advisory: "x" }, d: "text" })).toEqual({ ran: 1, skipped: 1, failed: 1 });
  });
});

describe("the text report", () => {
  const flood = report({
    "dead-code-guard": { status: "warning", issues: Array.from({ length: 9 }, (_, i) => issue("info", { code: "UNUSED_EXPORT", title: "Potentially Unused Export", message: `export ${i}` })) },
    "config-guard": { status: "issues", issues: [issue("warning", { code: "CFG", title: "Config" })] },
    "render-blocking-guard": { status: "ok", issues: [issue("info", { code: "CHECK_SKIPPED", message: "No index.html" })] },
    "bad-guard": { status: "error", issues: [issue("error", { code: "GUARD_ERROR", message: "boom" })] },
  });

  test("each module shows ran, skipped or failed, and the summary counts them", () => {
    const text = formatText(flood);
    expect(text).toContain("ran     dead-code-guard (9 findings: 9 info)");
    expect(text).toContain("ran     config-guard (1 finding: 1 warning)");
    expect(text).toContain("skipped render-blocking-guard (No index.html)");
    expect(text).toContain("failed  bad-guard (guard crashed: boom)");
    expect(text).toContain("Modules:       2 ran, 1 skipped, 1 failed");
  });

  test("repeated info findings are grouped: the first few are listed, the rest counted", () => {
    const text = formatText(flood);
    expect(INFO_SHOWN_PER_KIND).toBe(3);
    expect(text).toContain("export 0");
    expect(text).toContain("export 2");
    expect(text).not.toContain("export 3");
    expect(text).toContain('... and 6 more "Potentially Unused Export" (info), not listed; --all lists every finding');
  });

  test("--all lists every info finding and prints no grouping line", () => {
    const text = formatText(flood, { all: true });
    for (let i = 0; i < 9; i += 1) expect(text).toContain(`export ${i}`);
    expect(text).not.toContain("not listed");
    expect(formatReport(flood, "text", { all: true })).toBe(text);
    expect(formatReport(flood, "text")).toBe(formatText(flood));
  });

  test("only info is grouped: errors and warnings are always listed in full, kinds are counted apart, a missing code groups by title", () => {
    const many = (severity: string, code: string): unknown[] => Array.from({ length: 5 }, (_, i) => issue(severity, { code, message: `${severity}-${code}-${i}` }));
    const text = formatText(report({ m: { issues: [...many("warning", "W"), ...many("info", "A"), ...many("info", "B"), ...Array.from({ length: 4 }, (_, i) => ({ severity: "info", title: "No code", message: `nc-${i}` }))] } }));
    for (let i = 0; i < 5; i += 1) expect(text).toContain(`warning-W-${i}`);
    expect(text).toContain("info-A-2");
    expect(text).not.toContain("info-A-3");
    expect(text).toContain("info-B-2");
    expect(text).toContain('... and 2 more "T" (info)');
    expect(text).toContain("nc-2");
    expect(text).not.toContain("nc-3");
    expect(text).toContain('... and 1 more "No code" (info)');
  });

  test("json, html and csv are never shortened", () => {
    const json = formatReport(flood, "json");
    expect(JSON.parse(json).modules["dead-code-guard"].issues).toHaveLength(9);
    expect(formatReport(flood, "csv")).toBe(formatReport(flood, "csv", { all: true })); // counts only, no per-finding rows
    expect(formatReport(flood, "html")).toBe(formatReport(flood, "html", { all: true }));
    expect(formatReport(flood, "md")).toBe(formatReport(flood, "md", { all: true }));
  });

  test("a report with no modules prints no module line", () => {
    expect(formatText(report({}))).not.toContain("Modules:");
  });

  test("--all is a CLI flag", () => {
    expect(parseArgs(["audit", "--all"]).all).toBe(true);
    expect(parseArgs(["audit"]).all).toBeUndefined();
  });
});

describe("severity key", () => {
  test("is printed in the text report and takes its numbers from the scorecard", () => {
    const text = formatText(report({}));
    const key = severityKeyLines();
    for (const line of key) expect(text).toContain(line);
    expect(key[0]).toContain("Severity key");
    expect(key.join("\n")).toContain(`-${SEVERITY_PENALTY.critical}`);
    expect(key.join("\n")).toMatch(/error \(high\)\s+-10/);
    expect(key.join("\n")).toMatch(/warning \(medium\)\s+-4/);
    expect(key.join("\n")).toMatch(/low\s+-1/);
    expect(key.join("\n")).toMatch(/info\s+0\s+listed, never scored/);
    expect(key.join("\n")).toContain("cannot exceed 59");
  });
});
