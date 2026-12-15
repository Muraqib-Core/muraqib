import { afterEach, describe, expect, test } from "vitest";
import type { AgentIssue, AgentSeverity } from "../../../src/agent/types.js";
import { formatPlanJson, formatPlanText, verdictLine } from "../../../src/agent-v2/format.js";
import { createPlan, planFromIssues } from "../../../src/agent-v2/planner.js";
import { makeTmpProject, removeProject, writeProjectFile } from "./support.js";

let n = 0;
function issue(severity: AgentSeverity, over: Partial<AgentIssue> = {}): AgentIssue {
  n += 1;
  return { id: `i${n}`, module: "config-guard", code: "CONFIG_X", severity, title: "t", message: `m${n}`, file: `src/f${n}.ts`, line: n, tags: [], ...over };
}
const verdictOf = (issues: AgentIssue[]): string => verdictLine(planFromIssues("/p", issues));

describe("verdict line", () => {
  test("fail: says that critical/error issues block and that warnings never do", () => {
    expect(verdictOf([issue("error"), issue("warning"), issue("warning")])).toBe("Verdict: fail - 1 critical/error issue blocks; warnings never block (2 warnings)");
    expect(verdictOf([issue("critical"), issue("error"), issue("info")])).toBe("Verdict: fail - 2 critical/error issues block; warnings never block (0 warnings)");
  });

  test("pass with warnings: says how many still need attention", () => {
    expect(verdictOf([issue("warning")])).toBe("Verdict: pass - no critical/error issue, but 1 warning still needs attention");
    expect(verdictOf([issue("warning"), issue("warning"), issue("info")])).toBe("Verdict: pass - no critical/error issue, but 2 warnings still need attention");
  });

  test("pass with nothing, or with info only", () => {
    expect(verdictOf([])).toBe("Verdict: pass - no critical/error issue and no warning");
    expect(verdictOf([issue("info")])).toBe("Verdict: pass - no critical/error issue and no warning");
  });

  test("the text plan shows the verdict line and a separate step count", () => {
    const text = formatPlanText(planFromIssues("/p", [issue("error"), issue("warning")]));
    expect(text).toContain("Verdict: fail - 1 critical/error issue blocks");
    expect(text).toContain("Steps: 2 (0 auto-fixable, 2 manual)");
  });
});

describe("severity counts", () => {
  test("are taken before --max-steps cuts the list, and count each id once", () => {
    const a = issue("error");
    const plan = planFromIssues("/p", [a, { ...a }, issue("warning"), issue("warning"), issue("info")], 1);
    expect(plan.summary.bySeverity).toEqual({ critical: 0, error: 1, warning: 2, info: 1 });
    expect(plan.steps).toHaveLength(1);
    expect(verdictLine(plan)).toContain("2 warnings");
    expect(formatPlanText(plan)).toContain("Showing the first 1 of 4 issue(s) (--max-steps)");
  });

  test("the verdict itself is still the audit's: only critical/error make it fail", () => {
    expect(planFromIssues("/p", [issue("warning")]).verdict).toBe("pass");
    expect(planFromIssues("/p", [issue("error")]).verdict).toBe("fail");
  });

  test("the JSON carries the counts", () => {
    const json = JSON.parse(formatPlanJson(planFromIssues("/p", [issue("critical"), issue("warning")]))) as { summary: { bySeverity: Record<string, number> } };
    expect(json.summary.bySeverity).toEqual({ critical: 1, error: 0, warning: 1, info: 0 });
  });
});

describe("why real projects get their verdict", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const r of roots.splice(0)) removeProject(r);
  });
  function project(files: Record<string, string>): string {
    const root = makeTmpProject("agent-verdict-");
    roots.push(root);
    for (const [name, content] of Object.entries(files)) writeProjectFile(root, name, content);
    return root;
  }
  const PKG = JSON.stringify({ name: "p", version: "1.0.0", description: "d", license: "MIT", engines: { node: ">=20" }, scripts: { test: "echo ok" } });

  test("a tidy project without tsconfig.json fails, and the line says a missing config is an error", async () => {
    const root = project({ "package.json": PKG, ".gitignore": "node_modules\n.env\n", ".eslintignore": "dist\n", "src/a.ts": "export const a = 1;\n" });
    const plan = await createPlan({ projectRoot: root });
    expect(plan.steps.some((s) => s.code === "CONFIG_MISSING_CONFIG" && s.severity === "error")).toBe(true);
    expect(plan.verdict).toBe("fail");
    expect(verdictLine(plan)).toMatch(/^Verdict: fail - 1 critical\/error issue blocks; warnings never block/);
  });

  test("an app with SQL built from the request and a default secret passes, and the line still counts its warnings", async () => {
    const root = project({
      "package.json": PKG,
      "tsconfig.json": "{}",
      ".gitignore": "node_modules\n.env\n",
      ".eslintignore": "dist\n",
      "src/server.ts": [
        'import express from "express";',
        'import jwt from "jsonwebtoken";',
        "const app = express();",
        'app.get("/u", async (req, res) => {',
        '  const r = await db.query("SELECT * FROM users WHERE id = " + req.query.id);',
        "  res.json(r);",
        "});",
        'export const token = jwt.sign({ a: 1 }, process.env.JWT_SECRET || "secret");',
        "",
      ].join("\n"),
    });
    const plan = await createPlan({ projectRoot: root });
    expect(plan.steps.filter((s) => s.code.startsWith("SEC_")).length).toBeGreaterThanOrEqual(2);
    expect(plan.verdict).toBe("pass");
    expect(verdictLine(plan)).toMatch(/^Verdict: pass - no critical\/error issue, but \d+ warnings still need attention$/);
  });
});
