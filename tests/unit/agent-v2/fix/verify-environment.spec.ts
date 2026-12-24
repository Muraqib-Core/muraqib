import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { copyProject } from "../../../../src/agent-v2/fix/project-copy.js";
import { runFixSession } from "../../../../src/agent-v2/fix/session.js";
import { DEFAULT_FIXERS } from "../../../../src/agent-v2/fix/registry.js";
import { collectIssues } from "../../../../src/agent-v2/planner.js";
import { ENVIRONMENT_DEPENDENT_MODULES, stableKey, verifyFix } from "../../../../src/agent-v2/fix/verify.js";
import type { AgentIssue } from "../../../../src/agent/types.js";
import { badProject, fixContent, fixOf, issue } from "./helpers.js";
import { vi } from "vitest";

vi.setConfig({ testTimeout: 120_000 });

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

const MB = 1024 * 1024;
const tmpdirForTest = (): string => tmpdir();

/** The floating-promise project with a 1 MB image (over the 500 KB limit of image-guard). */
function projectWithBigImage(): string {
  const root = badProject();
  roots.push(root);
  writeFileSync(join(root, "src/a.ts"), "async function f(){}\nasync function g(){\n  f();\n}\n");
  writeFileSync(join(root, "src/b.ts"), "async function h(){}\nasync function k(){\n  h();\n}\n");
  mkdirSync(join(root, "assets"), { recursive: true });
  writeFileSync(join(root, "assets/hero.png"), Buffer.alloc(MB));
  return root;
}

const target = (): AgentIssue => issue("target", "Missing await at src/a.ts:3", { code: "ASYNC_MISSING_AWAIT", module: "async-guard" });
const heapIssue = (): AgentIssue => {
  const reading = issue("heap", "Heap fragmentation risk: 81.0% used", { code: "MEMORY_HEAP_FRAGMENTATION", module: "memory-guard" });
  delete reading.file;
  return reading;
};

describe("reproduction 1: a large image made verification reject every fix", () => {
  test("the real fix of a floating promise is kept although image-guard reports a file", async () => {
    const root = projectWithBigImage();
    const result = await runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS });
    expect(result.outcomes.length).toBeGreaterThan(0);
    for (const outcome of result.outcomes) expect(outcome.status, `${outcome.fix.title}: ${outcome.note ?? ""}`).toBe("verified");
  });

  test("a second round, whose baseline was measured in the first round's (deleted) copy, keeps every fix too", async () => {
    const root = projectWithBigImage();
    const result = await runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS });
    expect(result.outcomes.map((o) => o.status)).toEqual(["verified", "verified"]);
  });

  test("the same image measured in two different temp copies has the same key whichever folder is named", () => {
    const first = issue("a", "Image '../../tmp/muraqib-agent-copy-AAA111/assets/hero.png' is 1024KB", { module: "image-guard", code: "IMAGE_SIZE_EXCEEDED", file: "../../tmp/muraqib-agent-copy-AAA111/assets/hero.png" });
    const second = issue("b", "Image '..\\..\\Temp\\muraqib-agent-copy-BBB222\\assets\\hero.png' is 1024KB", { module: "image-guard", code: "IMAGE_SIZE_EXCEEDED", file: "..\\..\\Temp\\muraqib-agent-copy-BBB222\\assets\\hero.png" });
    expect(stableKey(first, join(tmpdirForTest(), "elsewhere"))).toBe(stableKey(second, join(tmpdirForTest(), "other")));
  });

  test("an issue of the project and the same issue in its temp copy have the same key", async () => {
    const root = projectWithBigImage();
    const copy = copyProject(root);
    roots.push(copy);
    const original = await collectIssues(root);
    const copied = await collectIssues(copy);
    if (!original.ok || !copied.ok) throw new Error("audit failed");
    const images = (list: AgentIssue[], at: string): string[] => list.filter((i) => i.module === "image-guard").map((i) => stableKey(i, at)).sort();
    expect(images(original.issues, root).length).toBe(1);
    expect(images(copied.issues, copy)).toEqual(images(original.issues, root));
  });
});

describe("reproduction 2: a memory reading that appears only in the second audit", () => {
  test("a correct fix is accepted when MEMORY_HEAP_FRAGMENTATION shows up only after the fix", async () => {
    const root = badProject();
    roots.push(root);
    let audits = 0;
    const collect = async (): Promise<AgentIssue[]> => (++audits === 1 ? [target()] : [heapIssue()]);
    const outcome = await verifyFix(root, fixOf({ resolves: ["target"], edits: [{ file: "src/a.ts", content: fixContent("") }] }), { collect });
    expect(outcome.accepted).toBe(true);
  });
});

describe("the key does not depend on where the audited folder is", () => {
  test("every issue of a project with findings from many guards keeps its key in a temp copy", async () => {
    const root = projectWithBigImage();
    writeFileSync(join(root, "src/b.ts"), `export const key = "${["sk", "live", "A1b2C3d4E5f6G7h8I9j0K1l2"].join("_")}";\nexport const port = process.env.APP_PORT;\nfetch("/x").then((r) => r.json());\n`);
    writeFileSync(join(root, "Dockerfile"), "FROM node:latest\nADD . /app\n");
    writeFileSync(join(root, "src/dead.ts"), "export function neverUsed(): number {\n  return 1;\n}\n");
    const copy = copyProject(root);
    roots.push(copy);
    const original = await collectIssues(root);
    const copied = await collectIssues(copy);
    if (!original.ok || !copied.ok) throw new Error("audit failed");
    const keys = (list: AgentIssue[], at: string): string[] => list.filter((i) => i.module !== "memory-guard").map((i) => stableKey(i, at)).sort();
    expect(new Set(original.issues.map((i) => i.module)).size).toBeGreaterThan(4);
    expect(keys(copied.issues, copy)).toEqual(keys(original.issues, root));
    // Paths are relative to the audited folder, so even as plain text the two audits now agree.
    const plain = (list: AgentIssue[]): string[] => list.filter((i) => i.module !== "memory-guard").map((i) => stableKey(i)).sort();
    expect(plain(copied.issues)).toEqual(plain(original.issues));
  });

  test("Windows spellings of the same folder give the same key", () => {
    const root = join(tmpdirForTest(), "muraqib-agent-copy-AbC123");
    const fromCwd = relative(process.cwd(), root);
    const spellings = [
      `Image '${fromCwd}/assets/hero.png' is 1024KB`,
      `Image '${fromCwd.split("/").join("\\")}\\assets\\hero.png' is 1024KB`,
      `Image '${root.split("/").join("\\")}\\assets\\hero.png' is 1024KB`,
      `Image '${root}/assets/hero.png' is 1024KB`,
    ];
    const keys = spellings.map((message) => stableKey(issue("i", message, { module: "image-guard", code: "IMAGE_SIZE_EXCEEDED", file: `${fromCwd.split("/").join("\\")}\\assets\\hero.png` }), root));
    expect(keys).toEqual(keys.map(() => keys[0]));
    expect(keys[0]).toBe("image-guard|IMAGE_SIZE_EXCEEDED|assets/hero.png|Image 'assets/hero.png' is 1024KB");
  });

  test("two different folders still give different keys when the file differs", () => {
    const a = stableKey(issue("i", "Image 'x/one.png' is 600KB", { file: "x/one.png" }), join(tmpdirForTest(), "one"));
    const b = stableKey(issue("i", "Image 'x/two.png' is 600KB", { file: "x/two.png" }), join(tmpdirForTest(), "one"));
    expect(a).not.toBe(b);
  });
});

describe("only machine-dependent modules are left out of the no-new-issue check", () => {
  const fixOfTarget = (): ReturnType<typeof fixOf> => fixOf({ resolves: ["target"], edits: [{ file: "src/a.ts", content: fixContent("") }] });

  test("the list is exactly the memory and network-latency guards, each with a reason", () => {
    expect([...ENVIRONMENT_DEPENDENT_MODULES].sort()).toEqual(["memory-guard", "network-latency-guard"]);
  });

  test.each([
    ["MEMORY_HEAP_FRAGMENTATION", "memory-guard"],
    ["MEMORY_HEAP_HIGH", "memory-guard"],
    ["MEMORY_RSS_HIGH", "memory-guard"],
    ["NETWORK_003", "network-latency-guard"],
  ])("%s that appears only after the fix does not reject it", async (code, module) => {
    const root = badProject();
    roots.push(root);
    let audits = 0;
    const collect = async (): Promise<AgentIssue[]> => (++audits === 1 ? [target()] : [issue("env", "Measured: 91.2% used", { code, module })]);
    expect((await verifyFix(root, fixOfTarget(), { collect })).accepted).toBe(true);
  });

  test("a memory issue that disappears after the fix is not a problem either", async () => {
    const root = badProject();
    roots.push(root);
    let audits = 0;
    const collect = async (): Promise<AgentIssue[]> => (++audits === 1 ? [target(), heapIssue()] : []);
    expect((await verifyFix(root, fixOfTarget(), { collect })).accepted).toBe(true);
  });

  test.each(["async-guard", "secret-guard", "image-guard", "config-guard", "dead-code-guard", "security-patterns-guard", "env-docs-guard"])("a new %s issue still rejects the fix, even beside a memory reading", async (module) => {
    const root = badProject();
    roots.push(root);
    let audits = 0;
    const collect = async (): Promise<AgentIssue[]> => (++audits === 1 ? [target()] : [heapIssue(), issue("new", "Something new", { code: "NEW", module })]);
    const outcome = await verifyFix(root, fixOfTarget(), { collect });
    expect(outcome.accepted).toBe(false);
    if (!outcome.accepted) expect(outcome.reason).toContain("new issues");
  });

  test("the targeted issue is always checked: it must be gone", async () => {
    const root = badProject();
    roots.push(root);
    const collect = async (): Promise<AgentIssue[]> => [target()];
    const outcome = await verifyFix(root, fixOfTarget(), { collect });
    expect(outcome.accepted).toBe(false);
    if (!outcome.accepted) expect(outcome.reason).toContain("still reported");
  });

  test("a memory issue the fix claims to resolve is still checked", async () => {
    const root = badProject();
    roots.push(root);
    const collect = async (): Promise<AgentIssue[]> => [heapIssue()];
    const outcome = await verifyFix(root, fixOf({ resolves: ["heap"], edits: [{ file: "src/a.ts", content: "x\n" }] }), { collect });
    expect(outcome.accepted).toBe(false);
  });
});
