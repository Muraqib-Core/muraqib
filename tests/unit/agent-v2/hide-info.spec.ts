import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { AgentIssue, AgentSeverity } from "../../../src/agent/types.js";
import { runAgentCli } from "../../../src/agent-v2/cli.js";
import { formatPlanJson, formatPlanText } from "../../../src/agent-v2/format.js";
import { planFromIssues } from "../../../src/agent-v2/planner.js";
import { makeTmpProject, removeProject, writeProjectFile } from "./support.js";

let n = 0;
function issue(severity: AgentSeverity, over: Partial<AgentIssue> = {}): AgentIssue {
  n += 1;
  return { id: `h${n}`, module: "config-guard", code: "CONFIG_X", severity, title: `title ${n}`, message: `message ${n}`, file: `src/f${n}.ts`, line: n, tags: [], ...over };
}
const unused = (): AgentIssue => issue("info", { module: "dead-code-guard", code: "UNUSED_EXPORT", title: "Potentially Unused Export", file: undefined as unknown as string });

describe("plan hides info steps by default", () => {
  const issues = [issue("warning"), issue("info"), unused(), unused()];

  test("counts them in one line and does not list them", () => {
    const text = formatPlanText(planFromIssues("/p", issues));
    expect(text).toContain("3 info item(s) hidden (use --all)");
    expect(text).not.toContain("UNUSED_EXPORT");
    expect(text).toContain("CONFIG_X");
    expect(text).toContain("Steps: 1 (0 auto-fixable, 1 manual)");
  });

  test("--all (all: true) lists them and prints no hidden line", () => {
    const text = formatPlanText(planFromIssues("/p", issues), { all: true });
    expect(text).not.toContain("hidden");
    expect(text.match(/UNUSED_EXPORT/g)?.length).toBe(2);
    expect(text).toContain("Steps: 4 (0 auto-fixable, 4 manual)");
  });

  test("an UNUSED_EXPORT is hidden even if a guard ever reports it above info", () => {
    const text = formatPlanText(planFromIssues("/p", [issue("warning", { code: "UNUSED_EXPORT", module: "dead-code-guard" })]));
    expect(text).toContain("1 info item(s) hidden (use --all)");
  });

  test("nothing but info: says there is nothing to fix and how many are hidden", () => {
    const text = formatPlanText(planFromIssues("/p", [issue("info")]));
    expect(text).toContain("Nothing to fix.");
    expect(text).toContain("1 info item(s) hidden (use --all)");
  });

  test("no info steps: no hidden line", () => {
    expect(formatPlanText(planFromIssues("/p", [issue("warning")]))).not.toContain("hidden");
  });

  test("the verdict line still counts every issue, hidden or not", () => {
    expect(formatPlanText(planFromIssues("/p", [issue("error"), issue("info")]))).toContain("Verdict: fail - 1 critical/error issue blocks");
  });

  test("the JSON always lists everything", () => {
    const json = JSON.parse(formatPlanJson(planFromIssues("/p", issues))) as { steps: unknown[] };
    expect(json.steps).toHaveLength(4);
  });

  test("a Windows-style path in a hidden step does not change the count", () => {
    const text = formatPlanText(planFromIssues("/p", [issue("info", { file: "src\\a\\b.ts" }), issue("warning")]));
    expect(text).toContain("1 info item(s) hidden (use --all)");
  });
});

describe("muraqib-agent plan --all", () => {
  let out: string[];
  let root: string;
  beforeEach(() => {
    out = [];
    vi.spyOn(process.stdout, "write").mockImplementation((c: string | Uint8Array) => (out.push(String(c)), true));
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    root = makeTmpProject("agent-all-");
    writeProjectFile(root, "package.json", JSON.stringify({ name: "p", version: "1.0.0", description: "d", license: "MIT", engines: { node: ">=20" }, scripts: { test: "echo ok" } }));
    writeProjectFile(root, "tsconfig.json", "{}");
    writeProjectFile(root, ".gitignore", "node_modules\n.env\n");
    writeProjectFile(root, ".eslintignore", "dist\n");
    writeProjectFile(root, "src/a.ts", "export const a = 1;\n");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    removeProject(root);
  });

  test("a project whose only finding is an unused export prints a hidden count, and --all lists it", async () => {
    expect(await runAgentCli(["plan", "--project", root])).toBe(0);
    const hidden = out.join("");
    expect(hidden).toMatch(/\d+ info item\(s\) hidden \(use --all\)/);
    expect(hidden).not.toContain("UNUSED_EXPORT");
    out.length = 0;
    expect(await runAgentCli(["plan", "--project", root, "--all"])).toBe(0);
    expect(out.join("")).toContain("UNUSED_EXPORT");
    expect(out.join("")).not.toContain("hidden");
  });

  test("--all is documented in the help", async () => {
    await runAgentCli(["plan", "--help"]);
    expect(out.join("")).toContain("--all");
  });
});
