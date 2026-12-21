import { describe, it, expect } from "vitest";
import { auditExitCode, isFailOnLevel, meetsFailOn, resolveFailOn } from "../../../src/core/audit-exit-code.js";
import type { AuditResult, AuditIssue } from "../../../src/core/types.js";

const issue = (severity: AuditIssue["severity"], code = "X"): AuditIssue => ({ code, severity, title: "t", message: "m", tags: [] });
const result = (issues: AuditIssue[], scan?: Partial<NonNullable<AuditResult["scan"]>>): AuditResult => ({
  status: "ok", module: "m", issues, message: "", timestamp: 0, duration: 0,
  ...(scan ? { scan: scan as NonNullable<AuditResult["scan"]> } : {}),
});

describe("auditExitCode", () => {
  it("0 for no results, clean results, info and (by default) warnings", () => {
    expect(auditExitCode([])).toBe(0);
    expect(auditExitCode([result([])])).toBe(0);
    expect(auditExitCode([result([issue("info"), issue("warning")])])).toBe(0);
  });
  it("1 for error or critical", () => {
    expect(auditExitCode([result([issue("error")])])).toBe(1);
    expect(auditExitCode([result([issue("critical")])])).toBe(1);
  });
  it("crashed guard (GUARD_ERROR) is blocking", () => {
    expect(auditExitCode([result([issue("error", "GUARD_ERROR")])])).toBe(1);
  });
  it("failOnWarning escalates warnings only", () => {
    expect(auditExitCode([result([issue("warning")])], true)).toBe(1);
    expect(auditExitCode([result([issue("info")])], true)).toBe(0);
  });
  it("each --fail-on level fails from its own severity upwards", () => {
    const table = {
      critical: { critical: 1, error: 0, warning: 0, info: 0 },
      error: { critical: 1, error: 1, warning: 0, info: 0 },
      warning: { critical: 1, error: 1, warning: 1, info: 0 },
      info: { critical: 1, error: 1, warning: 1, info: 1 },
    } as const;
    for (const [level, expected] of Object.entries(table)) {
      for (const [severity, code] of Object.entries(expected)) {
        if (!isFailOnLevel(level) || !isFailOnLevel(severity)) throw new Error("bad table");
        expect(auditExitCode([result([issue(severity)])], level), `${level} vs ${severity}`).toBe(code);
      }
    }
  });
  it("no findings pass at every level", () => {
    for (const level of ["critical", "error", "warning", "info"] as const) expect(auditExitCode([result([])], level)).toBe(0);
  });
  it("a boolean is the legacy failOnWarning argument", () => {
    expect(auditExitCode([result([issue("warning")])], false)).toBe(0);
    expect(auditExitCode([result([issue("error")])], false)).toBe(1);
  });
  it("a crashed guard (GUARD_ERROR, severity error) fails at error, warning and info but not critical", () => {
    const crashed = [result([issue("error", "GUARD_ERROR")])];
    expect(auditExitCode(crashed, "critical")).toBe(0);
    expect(auditExitCode(crashed, "error")).toBe(1);
    expect(auditExitCode(crashed, "info")).toBe(1);
  });
  it("scan flags fail even at the laxest level", () => {
    expect(auditExitCode([result([], { hasBlockingIssues: true, exitCode: 0 })], "critical")).toBe(1);
    expect(auditExitCode([result([], { hasBlockingIssues: false, exitCode: 1 })], "critical")).toBe(1);
  });
  it("3 beats every level", () => {
    for (const level of ["critical", "error", "warning", "info"] as const) {
      expect(auditExitCode([result([issue("critical")]), result([], { exitCode: 3 })], level)).toBe(3);
    }
  });
  it("scan flags", () => {
    expect(auditExitCode([result([], { hasBlockingIssues: true, exitCode: 0 })])).toBe(1);
    expect(auditExitCode([result([], { hasBlockingIssues: false, exitCode: 1 })])).toBe(1);
    expect(auditExitCode([result([], { hasBlockingIssues: false, exitCode: 0 })])).toBe(0);
  });
  it("3 beats blocking issues anywhere", () => {
    expect(auditExitCode([result([issue("critical")]), result([], { exitCode: 3 })])).toBe(3);
  });
});

describe("resolveFailOn", () => {
  it("defaults to error", () => {
    expect(resolveFailOn()).toBe("error");
    expect(resolveFailOn(undefined, false)).toBe("error");
  });
  it("--fail-on-warning means warning", () => {
    expect(resolveFailOn(undefined, true)).toBe("warning");
  });
  it("the stricter (lower) level wins when both are given", () => {
    expect(resolveFailOn("critical", true)).toBe("warning");
    expect(resolveFailOn("error", true)).toBe("warning");
    expect(resolveFailOn("warning", true)).toBe("warning");
    expect(resolveFailOn("info", true)).toBe("info");
    expect(resolveFailOn("critical", false)).toBe("critical");
  });
});

describe("meetsFailOn / isFailOnLevel", () => {
  it("orders critical > error > warning > info", () => {
    expect(meetsFailOn("critical", "critical")).toBe(true);
    expect(meetsFailOn("error", "critical")).toBe(false);
    expect(meetsFailOn("info", "warning")).toBe(false);
    expect(meetsFailOn("info", "info")).toBe(true);
  });
  it("accepts only the four levels", () => {
    expect(isFailOnLevel("warning")).toBe(true);
    expect(isFailOnLevel("fatal")).toBe(false);
    expect(isFailOnLevel(undefined)).toBe(false);
  });
});
