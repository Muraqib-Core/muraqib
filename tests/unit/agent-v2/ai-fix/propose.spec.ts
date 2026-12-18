import { FALLBACK_MODELS } from "../../../../src/ai/model-config.js";
import { rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createAiFixHook, type GeneratorFactory } from "../../../../src/agent-v2/ai-fix/propose.js";
import { CommandChecker } from "../../../../src/agent-v2/fix/command-check.js";
import { TsconfigFlagFixer } from "../../../../src/agent-v2/fix/fixers/tsconfig-flag.js";
import type { ProposedFix } from "../../../../src/agent-v2/fix/types.js";
import { createPlan } from "../../../../src/agent-v2/planner.js";
import { MATH_FIXED_LINE, aiProject } from "./project.js";

vi.setConfig({ testTimeout: 180_000 });

const roots: string[] = [];
const KEY = "AIza" + "x".repeat(35);
let saved: string | undefined;

beforeEach(() => {
  saved = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = KEY;
});
afterEach(() => {
  if (saved === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = saved;
  roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true }));
});

/** The rejected flip, as the session sees it: the fix of the tsconfig fixer for the project's noImplicitAny issue. */
async function flipOf(root: string): Promise<ProposedFix> {
  const plan = await createPlan({ projectRoot: root });
  const steps = plan.steps.filter((s) => s.fixClass === "tsconfig-flag");
  const results = new TsconfigFlagFixer().propose(steps, { projectRoot: root, choices: new Map() });
  const hit = results.find((r) => r.kind === "fix");
  if (hit?.kind !== "fix") throw new Error("no flip");
  return hit.fix;
}

const checkerFor = (root: string): CommandChecker => new CommandChecker({ commands: [], timeoutMs: 60_000, projectRoot: root });
const reply = (line: string): string => JSON.stringify({ edits: [{ file: "src/math.ts", line: 1, replacement: line }] });

function factoryOf(handler: (model: string, prompt: string) => Promise<string>): { factory: GeneratorFactory; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    factory: async (_key, model) => ({
      async generate({ prompt }) {
        calls.push(model);
        return handler(model, prompt);
      },
    }),
  };
}

const notFound = (): Error => Object.assign(new Error("models/x is not found"), { status: 404 });

describe("createAiFixHook.propose", () => {
  test("asks the model once and returns the flip plus the annotations as one fix", async () => {
    const root = aiProject();
    roots.push(root);
    const flip = await flipOf(root);
    const notice = vi.fn();
    const { factory, calls } = factoryOf(async () => reply(MATH_FIXED_LINE));
    const hook = createAiFixHook({ testCommands: ["node check.js"], dryRun: false, factory, notice });
    const proposal = await hook.propose(root, flip, checkerFor(root));
    expect(calls).toHaveLength(1);
    expect(notice).toHaveBeenCalledTimes(1);
    expect(notice.mock.calls[0]?.[0]).toContain("src/math.ts");
    expect(proposal.info).toMatchObject({ sent: true, errorsFound: 2, snippetsSent: 1, patchesProposed: 1, model: "gemini-flash-lite-latest" });
    expect(proposal.fix?.fixClass).toBe("ai-annotation");
    expect(proposal.fix?.edits.map((e) => e.file).sort()).toEqual(["src/math.ts", "tsconfig.json"]);
    expect(proposal.fix?.typeCheck?.label).toBe("noImplicitAny");
  });

  test("the same question is answered from memory: nothing is sent twice", async () => {
    const root = aiProject();
    roots.push(root);
    const flip = await flipOf(root);
    const { factory, calls } = factoryOf(async () => reply(MATH_FIXED_LINE));
    const hook = createAiFixHook({ testCommands: ["x"], dryRun: false, factory, notice: () => undefined });
    await hook.propose(root, flip, checkerFor(root));
    const again = await hook.propose(root, flip, checkerFor(root));
    expect(calls).toHaveLength(1);
    expect(again.info.sent).toBe(false);
    expect(again.info.notes.join(" ")).toContain("reused");
  });

  test("--ai-fix --dry-run prints exactly the request, never makes one and needs no key", async () => {
    delete process.env.GEMINI_API_KEY;
    const root = aiProject();
    roots.push(root);
    const flip = await flipOf(root);
    const factory = vi.fn();
    const notice = vi.fn();
    const hook = createAiFixHook({ testCommands: [], dryRun: true, factory, notice });
    const proposal = await hook.propose(root, flip, checkerFor(root));
    expect(factory).not.toHaveBeenCalled();
    expect(notice).not.toHaveBeenCalled();
    expect(proposal.fix).toBeUndefined();
    expect(proposal.info).toMatchObject({ dryRun: true, sent: false, snippetsSent: 1 });
    expect(proposal.info.failure).toBeUndefined();
    expect(proposal.info.payload).toContain("> 1| export function add(a, b) {");
    expect(proposal.info.payload).toContain("TS7006");
  });

  test("a dry run with the key set still sends nothing", async () => {
    const root = aiProject();
    roots.push(root);
    const factory = vi.fn();
    const hook = createAiFixHook({ testCommands: [], dryRun: true, factory });
    await hook.propose(root, await flipOf(root), checkerFor(root));
    expect(factory).not.toHaveBeenCalled();
  });

  test("without a key nothing is sent and the step reports a failure", async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    const root = aiProject();
    roots.push(root);
    const factory = vi.fn();
    const notice = vi.fn();
    const hook = createAiFixHook({ testCommands: ["x"], dryRun: false, factory, notice });
    const proposal = await hook.propose(root, await flipOf(root), checkerFor(root));
    expect(proposal.info.failure).toContain("GEMINI_API_KEY");
    expect(factory).not.toHaveBeenCalled();
    expect(notice).not.toHaveBeenCalled();
  });

  test("a secret that survives redaction stops everything: no notice, no request", async () => {
    const root = aiProject();
    roots.push(root);
    const flip = await flipOf(root);
    // a private key block on the error line cannot be sent
    const { writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    writeFileSync(join(root, "src/math.ts"), 'export function add(a, b) { return "-----BEGIN PRIVATE KEY-----"; }\n');
    const factory = vi.fn();
    const notice = vi.fn();
    const hook = createAiFixHook({ testCommands: ["x"], dryRun: false, factory, notice });
    const proposal = await hook.propose(root, flip, checkerFor(root));
    expect(proposal.info.failure).toBeDefined();
    expect(proposal.info.sent).toBe(false);
    expect(factory).not.toHaveBeenCalled();
    expect(notice).not.toHaveBeenCalled();
  });
});

describe("model not found (HTTP 404)", () => {
  test("falls back to the next model and says so", async () => {
    const root = aiProject();
    roots.push(root);
    const flip = await flipOf(root);
    const { factory, calls } = factoryOf(async (model) => {
      if (model === "gemini-flash-lite-latest") throw notFound();
      return reply(MATH_FIXED_LINE);
    });
    const hook = createAiFixHook({ testCommands: ["x"], dryRun: false, factory, notice: () => undefined, env: {} });
    const proposal = await hook.propose(root, flip, checkerFor(root));
    expect(calls).toEqual(["gemini-flash-lite-latest", "gemini-flash-latest"]);
    expect(proposal.info.model).toBe("gemini-flash-latest");
    expect(proposal.info.notes.join(" ")).toContain("gemini-flash-lite-latest answered 404");
    expect(proposal.fix).toBeDefined();
  });

  test("when every model answers 404 the step FAILS and lists how to set MURAQIB_AI_MODEL", async () => {
    const root = aiProject();
    roots.push(root);
    const flip = await flipOf(root);
    const { factory, calls } = factoryOf(async () => {
      throw notFound();
    });
    const hook = createAiFixHook({ testCommands: ["x"], dryRun: false, factory, notice: () => undefined, env: {} });
    const proposal = await hook.propose(root, flip, checkerFor(root));
    expect(calls).toHaveLength(1 + FALLBACK_MODELS.length);
    expect(proposal.fix).toBeUndefined();
    expect(proposal.info.failure).toContain("HTTP 404");
    expect(proposal.info.failure).toContain("MURAQIB_AI_MODEL");
    expect(proposal.info.failure).toContain("PowerShell");
  });

  test("a model chosen with MURAQIB_AGENT_MODEL is never replaced silently", async () => {
    const root = aiProject();
    roots.push(root);
    const flip = await flipOf(root);
    const { factory, calls } = factoryOf(async () => {
      throw notFound();
    });
    const hook = createAiFixHook({ testCommands: ["x"], dryRun: false, factory, notice: () => undefined, env: { MURAQIB_AGENT_MODEL: "my-model" } });
    const proposal = await hook.propose(root, flip, checkerFor(root));
    expect(calls).toEqual(["my-model"]);
    expect(proposal.info.failure).toContain("my-model");
  });

  test("another error does not try other models and never prints the error text", async () => {
    const root = aiProject();
    roots.push(root);
    const flip = await flipOf(root);
    const { factory, calls } = factoryOf(async () => {
      throw Object.assign(new Error(`boom ${KEY}`), { status: 403 });
    });
    const hook = createAiFixHook({ testCommands: ["x"], dryRun: false, factory, notice: () => undefined, env: {} });
    const proposal = await hook.propose(root, flip, checkerFor(root));
    expect(calls).toHaveLength(1);
    expect(proposal.info.failure).toContain("HTTP 403");
    expect(proposal.info.failure).not.toContain(KEY);
  });

  test("a reply with no usable edit is a failure, not a success", async () => {
    const root = aiProject();
    roots.push(root);
    const flip = await flipOf(root);
    const { factory } = factoryOf(async () => reply("export function add(a: any, b: any) {"));
    const hook = createAiFixHook({ testCommands: ["x"], dryRun: false, factory, notice: () => undefined });
    const proposal = await hook.propose(root, flip, checkerFor(root));
    expect(proposal.fix).toBeUndefined();
    expect(proposal.info.failure).toContain("no usable edit");
    expect(proposal.info.discarded[0]).toContain("contains any");
  });
});

