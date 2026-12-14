import { afterEach, describe, expect, test } from "vitest";
import { buildAgentReport } from "../../../src/agent/run-audit-for-agent.js";
import { formatText } from "../../../src/cli/formatters.js";
import type { AuditReport } from "../../../src/cli/types.js";
import type { AuditIssue, AuditResult } from "../../../src/core/types.js";
import { applyMuraqibIgnore } from "../../../src/orchestrator/apply-ignore.js";
import { collectAuditResults } from "../../../src/orchestrator/collect-results.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

const roots: string[] = [];
const project = (ignore?: string): string => {
  const root = makeTmpProject();
  roots.push(root);
  if (ignore !== undefined) writeProjectFile(root, ".muraqibignore", ignore);
  return root;
};
afterEach(() => {
  for (const r of roots.splice(0)) removeProject(r);
});

function issue(code: string, severity: AuditIssue["severity"], file?: string): AuditIssue {
  return { code, severity, title: code, message: code, module: "m", tags: [], ...(file === undefined ? {} : { location: { file, line: 1 } }) };
}

function result(issues: AuditIssue[], status: AuditResult["status"], scan?: AuditResult["scan"]): AuditResult {
  return { status, module: "m", issues, message: "", timestamp: 0, duration: 0, ...(scan === undefined ? {} : { scan }) };
}

describe("applyMuraqibIgnore", () => {
  test("without an ignore file nothing changes", () => {
    const input = [result([issue("A", "error", "src/a.ts")], "issues")];
    const out = applyMuraqibIgnore(project(), input);
    expect(out.results).toEqual(input);
    expect(out.ignored).toEqual({ issues: 0, files: 0 });
  });

  test("drops ignored files, counts issues and distinct files, keeps issues without a file", () => {
    const root = project("src/skip/\n");
    const out = applyMuraqibIgnore(root, [
      result([issue("A", "critical", "src/skip/a.ts"), issue("B", "warning", "src/skip/a.ts"), issue("C", "warning", "src/skip/b.ts"), issue("D", "info", "src/keep.ts"), issue("E", "info")], "error"),
    ]);
    expect(out.ignored).toEqual({ issues: 3, files: 2 });
    expect(out.results[0]?.issues.map((i) => i.code)).toEqual(["D", "E"]);
  });

  test("the status follows the remaining issues, and a result left empty becomes ok", () => {
    const root = project("src/skip/\n");
    const out = applyMuraqibIgnore(root, [
      result([issue("A", "critical", "src/skip/a.ts"), issue("B", "warning", "src/keep.ts")], "error"),
      result([issue("C", "error", "src/skip/c.ts")], "issues"),
    ]);
    expect(out.results.map((r) => r.status)).toEqual(["warning", "ok"]);
  });

  test("a scan result keeps its status and metadata", () => {
    const root = project("src/skip/\n");
    const scan = { exitCode: 1, hasBlockingIssues: true } as unknown as NonNullable<AuditResult["scan"]>;
    const out = applyMuraqibIgnore(root, [result([issue("A", "critical", "src/skip/a.ts")], "error", scan)]);
    expect(out.results[0]).toMatchObject({ status: "error", scan, issues: [] });
  });
});

describe("collectAuditResults with .muraqibignore", () => {
  test("reports how much was hidden", async () => {
    const root = project("src/skip/\n");
    writeProjectFile(root, "package.json", '{"name":"x","version":"1.0.0"}\n');
    writeProjectFile(root, "src/skip/a.ts", "export async function f(): Promise<void> {}\nexport function g(): void {\n  f();\n}\n");
    const hidden = await collectAuditResults({ projectRoot: root, modules: ["async"] });
    expect(hidden.ignored.issues).toBeGreaterThan(0);
    const unfiltered = await collectAuditResults({ projectRoot: project(), modules: ["async"] });
    expect(unfiltered.ignored).toEqual({ issues: 0, files: 0 });
  });
});

describe("reporting what was hidden", () => {
  test("the agent report carries `ignored` only when something was hidden", () => {
    const withIgnored = buildAgentReport("/p", [], {}, null, { issues: 2, files: 1 });
    expect(withIgnored).toMatchObject({ schemaVersion: "1.1", ignored: { issues: 2, files: 1 } });
    expect("ignored" in buildAgentReport("/p", [], {}, null, { issues: 0, files: 0 })).toBe(false);
    expect("ignored" in buildAgentReport("/p", [])).toBe(false);
  });

  test("the text report prints one line only when issues were hidden", () => {
    const base: AuditReport = { timestamp: 0, projectRoot: "/p", summary: { total: 0, critical: 0, error: 0, warning: 0, info: 0 }, modules: {} };
    expect(formatText(base)).not.toContain("hidden by .muraqibignore");
    expect(formatText({ ...base, ignored: { issues: 0, files: 0 } })).not.toContain("hidden by .muraqibignore");
    expect(formatText({ ...base, ignored: { issues: 3, files: 2 } })).toContain("3 issue(s) hidden by .muraqibignore");
  });
});
