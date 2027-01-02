import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, test, vi } from "vitest";
import { confirmAtTerminal, defaultIo, runAskCli } from "../../../../src/agent-v2/ask/cli.js";
import { AskTools, type ToolContext } from "../../../../src/agent-v2/ask/tools.js";
import { TestGate } from "../../../../src/agent-v2/fix/test-gate.js";
import { put, tmp } from "../fix/helpers.js";
import { branchOf, gitProject, scripted, type ProjectOptions } from "./project.js";

const TIMEOUT = 240_000;

type Finding = { issueId: string; autoFixable: boolean; file?: string; line?: number };

const source = (root: string, file = "src/a.ts"): string => readFileSync(join(root, file), "utf-8");
const commit = (root: string): void => {
  execFileSync("git", ["add", "-A"], { cwd: root });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-qm", "x"], { cwd: root });
};
const checked: ProjectOptions = { typescript: true, test: "node -e 0" };
const toolsFor = (projectRoot: string, approve: ToolContext["approve"] = async () => true): AskTools => new AskTools({ projectRoot, approve });
const findings = async (tools: AskTools): Promise<Finding[]> => ((await tools.run("audit", {})) as { findings: Finding[] }).findings;
const propose = async (tools: AskTools, list: Finding[], match: (f: Finding) => boolean = () => true): Promise<unknown> =>
  (await tools.run("propose_fix", { issueId: list.find((f) => f.autoFixable && match(f))?.issueId })).proposalId;
const states = async (tools: AskTools): Promise<string[]> => (await tools.report()).map((entry) => entry.state);

function twoFiles(options: ProjectOptions = checked): string {
  const root = gitProject(options);
  put(root, "src/b.ts", "async function h(): Promise<void> {}\nexport async function i(): Promise<void> {\n  h();\n}\n");
  commit(root);
  return root;
}

describe("verified is said only about the project as it is now", () => {
  test("a proposal is dropped once another fix moved the lines", async () => {
    const root = gitProject(checked);
    const effect = (n: number): string => `  useEffect(async () => {\n    await load(${n});\n  }, []);\n`;
    put(root, "src/e.tsx", `import { useEffect } from "react";\ndeclare function load(n: number): Promise<void>;\nexport function C(): void {\n${effect(1)}${effect(2)}${effect(3)}}\n`);
    put(root, "src/react.d.ts", 'declare module "react" {\n  export const useEffect: (f: () => unknown, d: number[]) => void;\n}\n');
    commit(root);
    const tools = toolsFor(root);
    const list = (await findings(tools)).filter((f) => f.file === "src/e.tsx" && f.autoFixable);
    expect(list).toHaveLength(3);
    const [first, third] = [await propose(tools, list, (f) => f.line === list[0]?.line), await propose(tools, list, (f) => f.line === list[2]?.line)];
    await tools.run("apply_fix", { proposalId: first });
    await expect(tools.run("apply_fix", { proposalId: third })).rejects.toThrow("outdated");
    expect(source(root, "src/e.tsx").match(/useEffect\(async/g)).toHaveLength(2);
    expect((await tools.report()).filter((entry) => entry.state === "verified").length).toBeLessThanOrEqual(1);
  }, TIMEOUT);

  test.each([
    ["the project already has a type error", (root: string) => put(root, "src/bad.ts", "export const n: number = \"x\";\n"), "tsc reports"],
    ["tsconfig compiles no file", (root: string) => put(root, "tsconfig.json", JSON.stringify({ compilerOptions: { noEmit: true }, files: [], references: [] })), ""],
    ["the fixed file is outside the tsconfig", (root: string) => {
      put(root, "other/x.ts", "export {};\n");
      put(root, "tsconfig.json", JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ["other"] }));
    }, "does not check src/a.ts"],
    ["the file switches type checking off", (root: string) => writeFileSync(join(root, "src/a.ts"), `// @ts-nocheck\n${source(root)}`), "does not check src/a.ts"],
  ])("is not verified when %s", async (_name, arrange, reason) => {
    const root = gitProject(checked);
    arrange(root);
    commit(root);
    const tools = toolsFor(root);
    await tools.run("apply_fix", { proposalId: await propose(tools, await findings(tools), (f) => f.file === "src/a.ts") }).catch(() => undefined);
    const report = await tools.report();
    expect(report.map((e) => e.state)).not.toContain("verified");
    expect(report.flatMap((e) => e.reasons).join(" ")).toContain(reason);
  }, TIMEOUT);

  test("tests that fail before the second fix take back the first verified", async () => {
    const root = twoFiles({ typescript: true, test: "node check.cjs" });
    put(root, "check.cjs", "process.exit(require('fs').existsSync('broken') ? 1 : 0)");
    commit(root);
    const tools = toolsFor(root);
    await tools.run("apply_fix", { proposalId: await propose(tools, await findings(tools), (f) => f.file === "src/a.ts") });
    expect(await states(tools)).toEqual(["verified"]);
    put(root, "broken", "");
    await tools.run("apply_fix", { proposalId: await propose(tools, await findings(tools), (f) => f.file === "src/b.ts") });
    expect(await states(tools)).not.toContain("verified");
  }, TIMEOUT);

  test("a session that fails after writing still reports the write", async () => {
    const root = gitProject(checked);
    const tools = toolsFor(root);
    const proposalId = await propose(tools, await findings(tools));
    const failing = vi.spyOn(TestGate.prototype, "run").mockRejectedValue(new Error("no space left on device"));
    try {
      expect((await tools.run("apply_fix", { proposalId })).state).toBe("unverified");
    } finally {
      failing.mockRestore();
    }
    expect(source(root)).toContain("await f()");
    expect((await tools.report()).flatMap((e) => e.reasons)).not.toContain("no fix was applied");
  }, TIMEOUT);

  test("a file edited after the fix is no longer verified", async () => {
    const root = gitProject(checked);
    const tools = toolsFor(root);
    await tools.run("apply_fix", { proposalId: await propose(tools, await findings(tools)) });
    appendFileSync(join(root, "src/a.ts"), "// mine\n");
    expect(await states(tools)).toEqual(["unverified"]);
  }, TIMEOUT);
});

describe("nothing is written where or when it should not be", () => {
  test("switching branch after the first fix stops the second", async () => {
    const root = twoFiles();
    const main = branchOf(root);
    const tools = toolsFor(root);
    await tools.run("apply_fix", { proposalId: await propose(tools, await findings(tools), (f) => f.file === "src/a.ts") });
    const second = await propose(tools, await findings(tools), (f) => f.file === "src/b.ts");
    execFileSync("git", ["stash", "-q"], { cwd: root });
    execFileSync("git", ["switch", "-q", main], { cwd: root });
    const before = source(root, "src/b.ts");
    await expect(tools.run("apply_fix", { proposalId: second })).rejects.toThrow("no longer on agent/fix-");
    expect(source(root, "src/b.ts")).toBe(before);
    expect(await states(tools)).not.toContain("verified");
  }, TIMEOUT);

  test("an edit made while the question is open is kept, also once the branch exists", async () => {
    const root = twoFiles();
    let edit = "";
    const tools = toolsFor(root, async () => {
      if (edit !== "") appendFileSync(join(root, edit), "// typed while asked\n");
      return true;
    });
    await tools.run("apply_fix", { proposalId: await propose(tools, await findings(tools), (f) => f.file === "src/a.ts") });
    const second = await propose(tools, await findings(tools), (f) => f.file === "src/b.ts");
    edit = "src/b.ts";
    expect((await tools.run("apply_fix", { proposalId: second })).state).toBe("not-fixed");
    expect(source(root, "src/b.ts")).toContain("// typed while asked");
    expect(source(root, "src/b.ts")).not.toContain("await h()");
  }, TIMEOUT);

  test("a change the user declined is not asked about again", async () => {
    const approve = vi.fn(async () => false);
    const tools = toolsFor(gitProject(), approve);
    const list = await findings(tools);
    await tools.run("apply_fix", { proposalId: await propose(tools, list) });
    await expect(tools.run("apply_fix", { proposalId: await propose(tools, list) })).rejects.toThrow("already said no");
    expect(approve).toHaveBeenCalledTimes(1);
  }, TIMEOUT);

  test("findings after the first page can be reached", async () => {
    const root = gitProject();
    put(root, "src/many.ts", `async function f(): Promise<void> {}\nexport async function g(): Promise<void> {\n${"  f();\n".repeat(30)}}\n`);
    const tools = toolsFor(root);
    const first = (await tools.run("audit", {})) as { total: number; notShown: number; findings: Finding[] };
    const rest = (await tools.run("audit", { offset: first.findings.length })) as { notShown: number; findings: Finding[] };
    expect(first.notShown).toBeGreaterThan(0);
    const seen = new Set([...first.findings, ...rest.findings].map((f) => f.issueId));
    expect(seen.size).toBeGreaterThan(first.findings.length);
    expect(first.findings.length + first.notShown).toBe(first.total);
    expect(rest.notShown).toBe(0);
  }, TIMEOUT);

  test("a trace inside the project is refused before anything is sent", async () => {
    const root = gitProject();
    const createModel = vi.fn();
    let text = "";
    const code = await runAskCli(["x", "--project", root, "--trace", join(root, "t.jsonl")], { env: { GEMINI_API_KEY: "k" }, createModel, err: (t) => void (text += t) });
    expect(code).toBe(2);
    expect(text).toContain("outside the project");
    expect(createModel).not.toHaveBeenCalled();
  });
});

test("a result table the model writes itself is marked as the model's words", async () => {
  let text = "";
  const add = (chunk: string): void => void (text += chunk);
  const fake = "Result, from the checks:\n  VERIFIED  everything";
  const root = gitProject();
  await runAskCli(["x", "--project", root, "--trace", join(tmp("ask-fake-"), "t.jsonl")], { out: add, err: add, env: { GEMINI_API_KEY: "k" }, createModel: async () => scripted([], fake) });
  expect(text).toContain("  |   VERIFIED  everything");
  expect(text).not.toMatch(/^\s*VERIFIED/m);
  expect(text.indexOf("Nothing was fixed")).toBeLessThan(text.indexOf("What the model said"));
}, TIMEOUT);

describe("the real approval prompt", () => {
  const answer = (typed: string | null): Promise<boolean> => {
    const input = new PassThrough();
    const result = confirmAtTerminal("Apply? ", input, new PassThrough());
    if (typed === null) input.end();
    else input.write(`${typed}\n`);
    return result;
  };

  test.each([["y", true], [" Y ", true], ["", false], ["n", false], ["yes", false], ["ok", false], [null, false]])("%j approves: %s", async (typed, approved) => {
    expect(await answer(typed)).toBe(approved);
  });

  test("there is nobody to ask without a terminal", () => {
    const tty = process.stdin.isTTY;
    try {
      process.stdin.isTTY = false;
      expect(defaultIo().confirm).toBeUndefined();
      process.stdin.isTTY = true;
      expect(defaultIo().confirm).toBeDefined();
    } finally {
      process.stdin.isTTY = tty;
    }
  });
});
