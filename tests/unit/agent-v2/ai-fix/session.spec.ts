import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createAiFixHook, type GeneratorFactory } from "../../../../src/agent-v2/ai-fix/propose.js";
import { DEFAULT_FIXERS } from "../../../../src/agent-v2/fix/registry.js";
import { runFixSession, type FixSessionResult } from "../../../../src/agent-v2/fix/session.js";
import type { ProposedFix } from "../../../../src/agent-v2/fix/types.js";
import { MATH_FIXED_LINE, MATH_SRC, aiProject } from "./project.js";
import { hashTree, put } from "../fix/helpers.js";

vi.setConfig({ testTimeout: 180_000 });

const roots: string[] = [];
let saved: string | undefined;
beforeEach(() => {
  saved = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = `AIza${"x".repeat(35)}`;
});
afterEach(() => {
  if (saved === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = saved;
  roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true }));
});

const answer = (line: string): GeneratorFactory => async () => ({ generate: async () => JSON.stringify({ edits: [{ file: "src/math.ts", line: 1, replacement: line }] }) });

function project(options: Parameters<typeof aiProject>[0] = {}): string {
  const root = aiProject(options);
  roots.push(root);
  return root;
}

function session(root: string, factory: GeneratorFactory, extra: Partial<Parameters<typeof runFixSession>[0]> = {}, tests = ["node check.js"]): Promise<FixSessionResult> {
  const hook = createAiFixHook({ testCommands: tests, dryRun: false, factory, notice: () => undefined });
  return runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS, aiFix: hook, verifyTimeoutMs: 60_000, ...extra });
}

describe("--ai-fix in a session", () => {
  test("keeps the flag change together with a verified annotation, in the patch, and leaves the project alone", async () => {
    const root = project();
    const before = hashTree(root);
    const result = await session(root, answer(MATH_FIXED_LINE));
    expect(result.ai).toMatchObject({ sent: true, patchesProposed: 1 });
    expect(result.ai?.failure).toBeUndefined();
    const kept = result.outcomes.find((o) => o.fix.fixClass === "ai-annotation");
    expect(kept?.status).toBe("verified");
    expect(result.outcomes.some((o) => o.fix.fixClass === "tsconfig-flag" && o.status === "rejected")).toBe(false);
    expect(result.patch).toContain('-    "noImplicitAny": false');
    expect(result.patch).toContain(`+${MATH_FIXED_LINE}`);
    expect(hashTree(root)).toBe(before);
  });

  test("the kept patch really compiles with the flag on and keeps the tests green", async () => {
    const root = project();
    const result = await session(root, answer(MATH_FIXED_LINE));
    execFileSync("git", ["init", "-q"], { cwd: root });
    const patchFile = join(root, "ai.patch");
    (await import("node:fs")).writeFileSync(patchFile, result.patch);
    execFileSync("git", ["apply", patchFile], { cwd: root });
    expect(readFileSync(join(root, "tsconfig.json"), "utf-8")).toContain('"noImplicitAny": true');
    execFileSync("node", ["node_modules/typescript/bin/tsc", "--noEmit"], { cwd: root });
    execFileSync("node", ["check.js"], { cwd: root });
  });

  test("a patch that makes the project's own lint worse is discarded, and --no-lint-gate (skipLint) lets it through", async () => {
    const root = project();
    put(root, "package.json", '{\n  "name": "ai-demo",\n  "version": "1.0.0",\n  "scripts": {\n    "test": "node check.js",\n    "lint": "node lint.cjs"\n  }\n}\n');
    put(root, "lint.cjs", 'const n = require("fs").readFileSync("src/math.ts", "utf8").includes(": number") ? 1 : 0;\nif (n > 0) { console.log("\\n✖ 1 problem (1 error, 0 warnings)"); process.exit(1); }\n');
    const blocked = await session(root, answer(MATH_FIXED_LINE));
    const discarded = blocked.outcomes.find((o) => o.fix.fixClass === "ai-annotation");
    expect(discarded?.status).toBe("rejected");
    expect(discarded?.note).toMatch(/lint got worse/);
    expect(blocked.ai?.discarded.join(" ")).toMatch(/lint got worse/);
    const allowed = await session(root, answer(MATH_FIXED_LINE), { skipLint: true });
    expect(allowed.outcomes.find((o) => o.fix.fixClass === "ai-annotation")?.status).toBe("verified");
  });

  test("a patch that makes the tests fail is discarded and the flag stays manual", async () => {
    const root = project({ test: "if (require('fs').readFileSync('src/math.ts','utf8').includes(': number')) { console.error('typed'); process.exit(1); }\n" });
    const result = await session(root, answer(MATH_FIXED_LINE));
    const ai = result.outcomes.find((o) => o.fix.fixClass === "ai-annotation");
    expect(ai?.status).toBe("rejected");
    expect(ai?.note).toContain("verify command failed");
    expect(result.ai?.discarded.join(" ")).toContain("discarded");
    expect(result.patch).not.toContain("noImplicitAny");
    expect(result.outcomes.some((o) => o.fix.fixClass === "tsconfig-flag" && o.status === "rejected")).toBe(true);
  });

  test("tests that already fail cannot judge the patch: it is discarded, not waved through", async () => {
    const root = project({ test: "process.exit(1);\n" });
    const result = await session(root, answer(MATH_FIXED_LINE));
    expect(result.outcomes.find((o) => o.fix.fixClass === "ai-annotation")).toMatchObject({ status: "rejected", note: expect.stringContaining("already fails before the change") });
    expect(result.patch).not.toContain("tsconfig.json");
  });

  test("a patch that leaves errors behind is discarded with the count", async () => {
    const root = project();
    const result = await session(root, answer("export function add(a: number, b) {"));
    expect(result.outcomes.find((o) => o.fix.fixClass === "ai-annotation")).toMatchObject({ status: "rejected", note: expect.stringContaining("adds 1 error") });
    expect(result.patch).not.toContain("tsconfig.json");
  });

  test("a forbidden edit never reaches verification", async () => {
    const root = project();
    const result = await session(root, answer("export function add(a: any, b: any) {"));
    expect(result.outcomes.some((o) => o.fix.fixClass === "ai-annotation")).toBe(false);
    expect(result.ai?.failure).toContain("no usable edit");
    expect(result.patch).not.toContain("tsconfig.json");
  });

  test("also works when the tsconfig only has strict: false (noImplicitAny is added, strict stays off)", async () => {
    const root = project({ strictOnly: true });
    const result = await session(root, answer(MATH_FIXED_LINE));
    const kept = result.outcomes.find((o) => o.fix.fixClass === "ai-annotation");
    expect(kept?.status).toBe("verified");
    expect(result.patch).toContain('+    "noImplicitAny": true,');
    expect(result.patch).toContain(`+${MATH_FIXED_LINE}`);
    expect(result.patch).not.toMatch(/^[-+].*"strict"/m);
  });

  test("CRLF files stay CRLF", async () => {
    const root = project({ crlf: true });
    const result = await session(root, answer(MATH_FIXED_LINE));
    expect(result.outcomes.find((o) => o.fix.fixClass === "ai-annotation")?.status).toBe("verified");
    const edit = result.outcomes.find((o) => o.fix.fixClass === "ai-annotation")?.fix.edits.find((e) => e.file === "src/math.ts");
    expect(edit?.content).toBe(MATH_SRC.replace("export function add(a, b) {", MATH_FIXED_LINE).replace(/\n/g, "\r\n"));
  });

  test("without --ai-fix nothing is asked and the result has no AI part", async () => {
    const root = project();
    const factory = vi.fn();
    const result = await runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS, verifyTimeoutMs: 60_000 });
    expect(result.ai).toBeUndefined();
    expect(factory).not.toHaveBeenCalled();
    expect(result.outcomes.find((o) => o.fix.fixClass === "tsconfig-flag")?.status).toBe("rejected");
  });

  test("nothing to type means nothing is sent", async () => {
    const root = project();
    (await import("node:fs")).writeFileSync(join(root, "src/math.ts"), "export function add(a: number, b: number): number {\n  return a + b;\n}\n");
    const factory = vi.fn();
    const result = await session(root, factory);
    expect(factory).not.toHaveBeenCalled();
    expect(result.ai?.sent).toBe(false);
    expect(result.ai?.notes.join(" ")).toContain("nothing was sent");
  });

  test("apply mode asks before writing: no answer means no change", async () => {
    const root = project();
    const approve = vi.fn(async (_fix: ProposedFix) => false);
    const declined = await session(root, answer(MATH_FIXED_LINE), { mode: "apply", approve });
    expect(readFileSync(join(root, "tsconfig.json"), "utf-8")).toContain('"noImplicitAny": false');
    expect(approve.mock.calls.filter(([fix]) => fix.fixClass === "ai-annotation")).toHaveLength(1);
    expect(declined.outcomes.find((o) => o.fix.fixClass === "ai-annotation")?.status).toBe("declined");
    expect(readFileSync(join(root, "src/math.ts"), "utf-8")).toBe(MATH_SRC);
    const yes = await session(root, answer(MATH_FIXED_LINE), { mode: "apply", approve: async () => true });
    expect(yes.outcomes.find((o) => o.fix.fixClass === "ai-annotation")?.status).toBe("applied");
    expect(readFileSync(join(root, "src/math.ts"), "utf-8")).toContain(MATH_FIXED_LINE);
    expect(readFileSync(join(root, "tsconfig.json"), "utf-8")).toContain('"noImplicitAny": true');
  });
});
