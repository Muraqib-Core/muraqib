import { describe, expect, test } from "vitest";
import type { AgentIssue } from "../../../../src/agent/types.js";
import type { FixOutcome, FixSessionResult } from "../../../../src/agent-v2/fix/session.js";
import type { Fixer } from "../../../../src/agent-v2/fix/types.js";
import { buildRunReport, type RunReportData } from "../../../../src/agent-v2/run/report.js";
import { behaviorNote, fixLines, leftForYou, newIssues, onlyModules, planBrief } from "../../../../src/agent-v2/run/summary.js";
import type { AgentPlan, FixClass, PlanStep } from "../../../../src/agent-v2/types.js";

const issue = (over: Partial<AgentIssue>): AgentIssue => ({ id: "i", module: "async-guard", code: "ASYNC_MISSING_AWAIT", severity: "warning", title: "t", message: "m", tags: [], ...over });

const step = (over: Partial<PlanStep>): PlanStep => ({ rank: 1, issueId: "i", module: "async-guard", code: "C", severity: "warning", title: "t", fixClass: "manual", autoFixable: false, reasons: [], ...over });

function plan(steps: PlanStep[]): AgentPlan {
  const counts = { critical: 0, error: 0, warning: 0, info: 0 };
  for (const s of steps) counts[s.severity] += 1;
  return { schemaVersion: "1.0", projectRoot: "/p", verdict: "pass", ok: true, steps, summary: { total: steps.length, autoFixable: steps.filter((s) => s.autoFixable).length, manual: steps.filter((s) => !s.autoFixable).length, byFixClass: { "floating-promise": 0, "deprecated-buffer": 0, "async-effect": 0, "hardcoded-secret": 0, "env-documentation": 0, "env-gitignore": 0, "config-engines": 0, "tsconfig-flag": 0, manual: 0 }, bySeverity: counts } };
}

const outcome = (fixClass: FixClass, title: string, status: FixOutcome["status"] = "verified", edits: string[] = ["src/a.ts"]): FixOutcome => ({ fix: { id: `${fixClass}|${title}`, fixClass, title, resolves: [], edits: edits.map((file) => ({ file, content: "" })), warnings: [], removesSecret: fixClass === "hardcoded-secret" }, status });

describe("newIssues", () => {
  test("an issue that was there before is not new, a second copy of it is", () => {
    const a = issue({ id: "1", file: "src/a.ts", message: "x at src/a.ts:3" });
    const b = issue({ id: "2", file: "src/a.ts", message: "x at src/a.ts:9" });
    expect(newIssues([a], [b], "/p")).toEqual([]);
    expect(newIssues([a], [a, b], "/p")).toHaveLength(1);
  });

  test("an unrelated new issue is reported; machine-dependent modules never are", () => {
    const fresh = issue({ id: "9", module: "secret-guard", code: "SECRET_API_KEY", file: "src/k.ts", message: "key" });
    const mem = issue({ id: "8", module: "memory-guard", code: "MEMORY_HEAP_FRAGMENTATION", message: "87% used" });
    expect(newIssues([], [fresh, mem], "/p")).toEqual([fresh]);
  });

  test("Windows spellings of the project root do not make an old issue look new", () => {
    const root = "C:\\Users\\me\\proj";
    const before = issue({ file: `${root}\\img\\a.png`, message: `Image '${root}\\img\\a.png' is large` });
    const after = issue({ file: "C:/Users/me/proj/img/a.png", message: "Image 'C:/Users/me/proj/img/a.png' is large" });
    expect(newIssues([before], [after], root)).toEqual([]);
  });
});

describe("the printed pieces", () => {
  test("planBrief counts severities, fixable against manual, and hides info unless --all", () => {
    const p = plan([step({ severity: "error", autoFixable: true, fixClass: "hardcoded-secret" }), step({ severity: "warning" }), step({ severity: "info", code: "X" }), step({ code: "UNUSED_EXPORT" })]);
    const brief = planBrief(p, false).join("\n");
    expect(brief).toContain("Issues: 4 (critical 0, error 1, warning 2, info 1)");
    expect(brief).toContain("Fixable by the agent: 1   Manual: 1   (2 info item(s) hidden, use --all)");
    expect(planBrief(p, true).join("\n")).toContain("[info] X (no file) (manual)");
  });

  test("behavior notes name what changes at run time", () => {
    expect(behaviorNote(outcome("hardcoded-secret", "Move secret"))).toContain("process.env");
    expect(behaviorNote(outcome("floating-promise", "Add .catch() to the x chain"))).toContain("console.error");
    expect(behaviorNote(outcome("floating-promise", "Add await to f()"))).toContain("awaited");
    expect(behaviorNote(outcome("env-gitignore", "Add .env to .gitignore"))).toContain("does not untrack");
    expect(behaviorNote(outcome("env-documentation", "Create .env.example"))).toBeUndefined();
  });

  test("a fix line shows the files; Windows-style names are printed as given", () => {
    expect(fixLines(outcome("env-documentation", "Create .env.example", "verified", ["src\\a.ts", "src\\a.ts", ".env.example"]))[0]).toBe("  - Create .env.example [src\\a.ts, .env.example]");
  });

  test("leftForYou lists the reason the planner gave, else the advice, and counts the rest", () => {
    const p = plan([step({ file: ".env", code: "CONFIG_EXPOSED_SECRET", severity: "critical", reasons: ["severity critical", "needs manual fix: tracked by git, run git rm --cached .env"] }), step({ recommendation: "do x" }), step({}), step({ severity: "info", recommendation: "ignored" })]);
    const { listed, unexplained } = leftForYou(p);
    expect(listed.map((i) => i.note)).toEqual(["tracked by git, run git rm --cached .env", "do x"]);
    expect(unexplained).toBe(1);
  });

  test("onlyModules hands a fixer only the steps of the chosen modules", () => {
    const seen: string[] = [];
    const base: Fixer = { fixClass: "floating-promise", handles: () => true, propose: (steps) => (seen.push(...steps.map((s) => s.module)), []) };
    const [scoped] = onlyModules([base], ["secret"]);
    scoped?.propose([step({ module: "secret-guard" }), step({ module: "async-guard" })], { projectRoot: "/p", choices: new Map() });
    expect(seen).toEqual(["secret-guard"]);
    expect(onlyModules([base], [])[0]).toBe(base);
  });
});

describe("buildRunReport", () => {
  const SECRET = ["sk", "live", "A1b2C3d4E5f6G7h8I9j0K1l2"].join("_");
  const result = (outcomes: FixOutcome[]): FixSessionResult => ({ ok: true, mode: "apply", outcomes, decisions: [], skipped: [], patch: "" });

  test("holds every section, the before/after table and the commands, and never a secret value", () => {
    const applied = outcome("hardcoded-secret", `Move secret in src/a.ts:1 to process.env.KEY (was ${SECRET})`, "applied", ["src/a.ts", ".env.example"]);
    applied.fix.warnings = ["Rotate this credential: it was written in source code"];
    const data: RunReportData = {
      projectRoot: "C:\\work\\app",
      outcome: "applied",
      planBefore: plan([step({ severity: "critical", autoFixable: true }), step({ severity: "info" })]),
      planAfter: plan([step({ severity: "info" })]),
      applied: result([applied, outcome("floating-promise", "Add await to f()", "rejected")]),
      dry: result([outcome("hardcoded-secret", "Move secret", "verified")]),
      branch: "agent/fix-20261215",
      previous: "main",
      introduced: [],
    };
    const text = buildRunReport(data);
    expect(text).toContain("| critical | 1 | 0 |");
    expect(text).toContain("- Result: applied on branch `agent/fix-20261215`");
    expect(text).toContain("git diff main..agent/fix-20261215");
    expect(text).toContain("git restore . && git clean -fd && git switch main");
    expect(text).toContain("muraqib-agent pr-description");
    expect(text).toContain("Rotate this credential");
    expect(text).toContain("- Add await to f(): rejected by the verification");
    expect(text).toContain("`C:\\work\\app`");
    expect(text).not.toContain(SECRET);
    expect(text.endsWith("\n")).toBe(true);
  });

  test("a new issue is shouted with the way back", () => {
    const text = buildRunReport({ projectRoot: "/p", outcome: "applied", planBefore: plan([]), planAfter: plan([step({})]), branch: "agent/fix-1", previous: "main", introduced: [issue({ code: "NEW_THING", severity: "error", file: "src/n.ts" })] });
    expect(text).toContain("**1 new issue(s) appeared after the fixes.");
    expect(text).toContain("- [error] NEW_THING (`src/n.ts`)");
    expect(text).toContain("git switch main");
  });

  test("a declined or dry run says nothing was applied", () => {
    const text = buildRunReport({ projectRoot: "/p", outcome: "dry-run", planBefore: plan([]), dry: result([outcome("floating-promise", "Add await to f()")]), introduced: [] });
    expect(text).toContain("Accepted fixes (not applied)");
    expect(text).toContain("| critical | 0 | - |");
    expect(text).toContain("Issues: 0 -> not re-audited");
  });
});
