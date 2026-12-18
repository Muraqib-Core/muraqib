import { afterEach, describe, expect, test } from "vitest";
import { FloatingPromiseFixer } from "../../../../../src/agent-v2/fix/fixers/floating-promise.js";
import { verifyFix } from "../../../../../src/agent-v2/fix/verify.js";
import { createPlan } from "../../../../../src/agent-v2/planner.js";
import type { PlanStep } from "../../../../../src/agent-v2/types.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../../support.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(removeProject));

function project(files: Record<string, string>): string {
  const root = makeTmpProject("agent-v2-fpw-");
  roots.push(root);
  writeProjectFile(root, "package.json", JSON.stringify({ name: "t", version: "1.0.0" }));
  for (const [name, content] of Object.entries(files)) writeProjectFile(root, name, content);
  return root;
}

async function stepsOf(root: string): Promise<PlanStep[]> {
  return (await createPlan({ projectRoot: root })).steps.filter((s) => s.module === "async-guard");
}

const DECL = "async function save(x: number): Promise<void> {}\n";

describe("the fixer on the widened async findings", () => {
  test.each([
    ["a call with an argument", `${DECL}export async function run(): Promise<void> {\n  save(1);\n}\n`, "  await save(1);"],
    ["a call with several arguments", `${DECL}export async function run(): Promise<void> {\n  save(1, 2);\n}\n`, "  await save(1, 2);"],
    ["a multi-line call", `${DECL}export async function run(): Promise<void> {\n  save(\n    1,\n  );\n}\n`, "  await save("],
    ["this.method(args) in an async method", "export class A {\n  async save(x: number): Promise<void> {}\n  async run(): Promise<void> {\n    this.save(1);\n  }\n}\n", "    await this.save(1);"],
  ])("%s inside an async function gets an await and the fix passes the verification gate", async (_name, source, expectedLine) => {
    const root = project({ "src/app.ts": source });
    const steps = await stepsOf(root);
    expect(steps.filter((s) => s.fixClass === "floating-promise")).toHaveLength(1);
    const result = new FloatingPromiseFixer().propose(steps.filter((s) => s.fixClass === "floating-promise"), { projectRoot: root, choices: new Map() })[0];
    expect(result?.kind).toBe("fix");
    if (result?.kind !== "fix") return;
    expect(result.fix.edits[0]?.content).toContain(expectedLine);
    expect((await verifyFix(root, result.fix)).accepted).toBe(true);
  });

  test("a call to an async function imported with a relative import gets an await", async () => {
    const root = project({
      "src/charge.ts": "export async function charge(id: number): Promise<void> {}\n",
      "src/job.ts": "import { charge } from './charge';\nexport async function run(): Promise<void> {\n  charge(1);\n}\n",
    });
    const steps = (await stepsOf(root)).filter((s) => s.fixClass === "floating-promise");
    expect(steps).toHaveLength(1);
    const result = new FloatingPromiseFixer().propose(steps, { projectRoot: root, choices: new Map() })[0];
    expect(result?.kind).toBe("fix");
    if (result?.kind !== "fix") return;
    expect(result.fix.edits[0]?.file).toBe("src/job.ts");
    expect(result.fix.edits[0]?.content).toContain("  await charge(1);");
    expect((await verifyFix(root, result.fix)).accepted).toBe(true);
  });

  test("a dropped Promise.all stays a manual step, even inside an async function", async () => {
    const root = project({ "src/app.ts": "export async function run(): Promise<void> {\n  Promise.all([\n    fetch('/a'),\n    fetch('/b'),\n  ]);\n}\n" });
    const steps = await stepsOf(root);
    const combinator = steps.find((s) => s.detail?.includes("Promise.all"));
    expect(combinator).toMatchObject({ code: "ASYNC_MISSING_AWAIT", fixClass: "manual", autoFixable: false });
  });

  test("the fixer itself skips a Promise.all step it is handed", async () => {
    const root = project({ "src/app.ts": "export async function run(): Promise<void> {\n  Promise.allSettled([fetch('/a')]);\n}\n" });
    const step = (await stepsOf(root)).find((s) => s.detail?.includes("Promise.allSettled"));
    expect(step).toBeDefined();
    if (step === undefined) return;
    const result = new FloatingPromiseFixer().propose([{ ...step, fixClass: "floating-promise", autoFixable: true }], { projectRoot: root, choices: new Map() })[0];
    expect(result?.kind).toBe("skip");
  });

  test("a call with arguments in a non-async callback asks, and the 'async' choice is refused for a callback", async () => {
    const root = project({ "src/app.ts": `${DECL}export function run(items: number[]): void {\n  items.forEach((i) => {\n    save(i);\n  });\n}\n` });
    const steps = (await stepsOf(root)).filter((s) => s.fixClass === "floating-promise");
    expect(steps).toHaveLength(1);
    const asked = new FloatingPromiseFixer().propose(steps, { projectRoot: root, choices: new Map() })[0];
    expect(asked?.kind).toBe("decision");
    const choices = new Map([[steps[0]?.issueId ?? "", "async"]]);
    expect(new FloatingPromiseFixer().propose(steps, { projectRoot: root, choices })[0]?.kind).toBe("skip");
  });

  test("a call with arguments at module top level only offers .catch()", async () => {
    const root = project({ "src/app.ts": `${DECL}save(1);\n` });
    const steps = (await stepsOf(root)).filter((s) => s.fixClass === "floating-promise");
    const asked = new FloatingPromiseFixer().propose(steps, { projectRoot: root, choices: new Map() })[0];
    expect(asked?.kind).toBe("decision");
    if (asked?.kind !== "decision") return;
    expect(asked.decision.options.map((o) => o.key)).toEqual(["catch", "void"]);
  });

  test("a .then chain without .catch that is a statement of its own is auto-fixable", async () => {
    const root = project({ "src/app.ts": "export function run(): void {\n  fetch('/a').then(use);\n}\n" });
    const steps = await stepsOf(root);
    expect(steps.find((s) => s.code === "ASYNC_THEN_WITHOUT_CATCH")).toMatchObject({ fixClass: "floating-promise", autoFixable: true });
  });

  test("a .then chain without .catch that is part of a ternary is a manual step, with the reason", async () => {
    const root = project({ "src/app.ts": "export function run(ok: boolean): void {\n  ok ? fetch('/a').then(use) : undefined;\n}\n" });
    const step = (await stepsOf(root)).find((s) => s.code === "ASYNC_THEN_WITHOUT_CATCH");
    expect(step).toMatchObject({ fixClass: "manual", autoFixable: false });
    expect(step?.reasons.join(" ")).toContain("ternary or logical");
  });
});
