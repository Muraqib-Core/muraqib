import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { AskTools, TOOL_SPECS, type ToolContext } from "../../../../src/agent-v2/ask/tools.js";
import { hashTree, put, tmp } from "../fix/helpers.js";
import { branchOf, gitProject } from "./project.js";

const TIMEOUT = 120_000;

type Finding = { issueId: string; autoFixable: boolean };

async function proposeFirst(tools: AskTools): Promise<string> {
  const { findings } = (await tools.run("audit", {})) as { findings: Finding[] };
  const proposed = await tools.run("propose_fix", { issueId: findings.find((f) => f.autoFixable)?.issueId });
  return proposed.proposalId as string;
}

const toolsFor = (projectRoot: string, approve: ToolContext["approve"]): AskTools => new AskTools({ projectRoot, approve });
const source = (root: string): string => readFileSync(join(root, "src/a.ts"), "utf-8");

describe("the three tools", () => {
  test("there are three, and none takes a path, a command or an approval", () => {
    expect(TOOL_SPECS.map((t) => t.name)).toEqual(["audit", "propose_fix", "apply_fix"]);
    expect(TOOL_SPECS.flatMap((t) => Object.keys((t.parameters as { properties: object }).properties))).toEqual(["offset", "issueId", "proposalId"]);
  });

  test("proposing writes nothing and asks nobody", async () => {
    const root = gitProject();
    const before = hashTree(root);
    const approve = vi.fn(async () => true);
    await proposeFirst(toolsFor(root, approve));
    expect(hashTree(root)).toBe(before);
    expect(approve).not.toHaveBeenCalled();
  }, TIMEOUT);

  test("a declined apply writes nothing, makes no branch and is reported as not fixed", async () => {
    const root = gitProject();
    const before = hashTree(root);
    const branch = branchOf(root);
    const tools = toolsFor(root, async () => false);
    const result = await tools.run("apply_fix", { proposalId: await proposeFirst(tools) });
    expect(result.state).toBe("not-fixed");
    expect(hashTree(root)).toBe(before);
    expect(branchOf(root)).toBe(branch);
    expect((await tools.report()).map((e) => e.state)).toEqual(["not-fixed"]);
  }, TIMEOUT);

  test("verified when tsc and the tests really ran and passed", async () => {
    const root = gitProject({ typescript: true, test: "node -e 0" });
    const tools = toolsFor(root, async () => true);
    const result = await tools.run("apply_fix", { proposalId: await proposeFirst(tools) });
    expect(result).toMatchObject({ state: "verified" });
    expect(source(root)).toContain("await f()");
    expect(branchOf(root)).toMatch(/^agent\/fix-/);
    expect((await tools.report()).map((e) => e.state)).toEqual(["verified"]);
  }, TIMEOUT);

  test("without a compiler or tests the same fix is only unverified", async () => {
    const root = gitProject();
    const tools = toolsFor(root, async () => true);
    const result = await tools.run("apply_fix", { proposalId: await proposeFirst(tools) });
    expect(result.state).toBe("unverified");
    expect(String(result.reasons)).toContain("tsc did not run");
    expect(String(result.reasons)).toContain("tests did not run");
  }, TIMEOUT);

  test("a fix undone before the report is not reported as fixed", async () => {
    const root = gitProject({ typescript: true, test: "node -e 0" });
    const original = source(root);
    const tools = toolsFor(root, async () => true);
    await tools.run("apply_fix", { proposalId: await proposeFirst(tools) });
    put(root, "src/a.ts", original);
    expect((await tools.report()).map((e) => e.state)).toEqual(["not-fixed"]);
  }, TIMEOUT);

  test("a fix that breaks the project's tests is dropped before anyone is asked", async () => {
    const root = gitProject({ test: `node -e "process.exit(require('fs').readFileSync('src/a.ts','utf8').includes('await f') ? 1 : 0)"` });
    const before = hashTree(root);
    await expect(proposeFirst(toolsFor(root, async () => true))).rejects.toThrow("failed its checks");
    expect(hashTree(root)).toBe(before);
  }, TIMEOUT);

  test("a dirty working tree is refused before asking", async () => {
    const root = gitProject();
    const approve = vi.fn(async () => true);
    const tools = toolsFor(root, approve);
    const proposalId = await proposeFirst(tools);
    put(root, "notes.txt", "mine");
    await expect(tools.run("apply_fix", { proposalId })).rejects.toThrow("uncommitted changes");
    expect(approve).not.toHaveBeenCalled();
  }, TIMEOUT);

  test("a finding only a person can fix, or that needs a decision, is refused with the reason", async () => {
    const root = gitProject();
    put(root, "src/b.ts", "async function h(): Promise<void> {}\nexport function plain(): void {\n  h();\n}\n");
    const tools = toolsFor(root, async () => true);
    const { findings } = (await tools.run("audit", {})) as { findings: (Finding & { file?: string })[] };
    await expect(tools.run("propose_fix", { issueId: findings.find((f) => !f.autoFixable)?.issueId })).rejects.toThrow("left to a person");
    await expect(tools.run("propose_fix", { issueId: findings.find((f) => f.autoFixable && f.file === "src/b.ts")?.issueId })).rejects.toThrow("has to decide");
  }, TIMEOUT);

  test("an unknown proposal and a second apply of the same one are refused", async () => {
    const tools = toolsFor(gitProject(), async () => true);
    await expect(tools.run("apply_fix", { proposalId: "p9" })).rejects.toThrow("Unknown proposalId");
    const proposalId = await proposeFirst(tools);
    await tools.run("apply_fix", { proposalId });
    await expect(tools.run("apply_fix", { proposalId })).rejects.toThrow("already applied");
  }, TIMEOUT);

  test("a project that is not a git repository is never written", async () => {
    const root = tmp("agent-v2-nogit-");
    put(root, "package.json", JSON.stringify({ name: "nogit", version: "1.0.0" }));
    put(root, "src/a.ts", "async function f(): Promise<void> {}\nexport async function g(): Promise<void> {\n  f();\n}\n");
    const before = hashTree(root);
    const tools = toolsFor(root, async () => true);
    await expect(tools.run("apply_fix", { proposalId: await proposeFirst(tools) })).rejects.toThrow("Cannot apply");
    expect(hashTree(root)).toBe(before);
  }, TIMEOUT);

  test.each([
    ["delete_project", {}, "Unknown tool"],
    ["propose_fix", {}, "issueId is required"],
    ["propose_fix", { issueId: "nope" }, "Unknown issueId"],
    ["apply_fix", { proposalId: "p9" }, "Unknown proposalId"],
  ])("%s %j is an error for the model", async (name, args, message) => {
    await expect(toolsFor(gitProject(), async () => true).run(name, args)).rejects.toThrow(message);
  });
});
