import { afterEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_FIXERS } from "../../../../src/agent-v2/fix/registry.js";
import { runFixSession } from "../../../../src/agent-v2/fix/session.js";
import { createPlan } from "../../../../src/agent-v2/planner.js";
import type { PlanStep } from "../../../../src/agent-v2/types.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../support.js";
import { hashTree } from "./helpers.js";

vi.setConfig({ testTimeout: 120_000 });

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(removeProject));

function project(files: Record<string, string>): string {
  const root = makeTmpProject("agent-v2-then-js-");
  roots.push(root);
  writeProjectFile(root, "package.json", JSON.stringify({ name: "t", version: "1.0.0" }));
  for (const [name, content] of Object.entries(files)) writeProjectFile(root, name, content);
  return root;
}

const thenSteps = async (root: string): Promise<PlanStep[]> => (await createPlan({ projectRoot: root })).steps.filter((s) => s.code === "ASYNC_THEN_WITHOUT_CATCH");
const apply = (root: string): ReturnType<typeof runFixSession> => runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });

const CHAIN = "const db = require('./db');\ndb.connect().then(() => {\n  start();\n});\n";

describe("a .then chain nobody handles in plain JavaScript", () => {
  test.each(["js", "mjs", "cjs"])("in .%s is in the plan as a manual step with the reason, and fix --apply leaves the file untouched", async (ext) => {
    const root = project({ [`src/server.${ext}`]: CHAIN });
    const steps = await thenSteps(root);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ fixClass: "manual", autoFixable: false });
    expect(steps[0]?.reasons.join(" ")).toContain("JavaScript auto-fix not enabled yet");
    const before = hashTree(root);
    await apply(root);
    expect(hashTree(root)).toBe(before);
  });

  test("a TypeScript file next to it is still fixed", async () => {
    const root = project({ "src/server.js": CHAIN, "src/other.ts": "declare function load(): Promise<number>;\nexport function f(): void {\n  load().then((x) => console.log(x));\n}\n" });
    const steps = await thenSteps(root);
    expect(steps.map((s) => [s.file, s.autoFixable])).toEqual([
      ["src/other.ts", true],
      ["src/server.js", false],
    ]);
  });
});
