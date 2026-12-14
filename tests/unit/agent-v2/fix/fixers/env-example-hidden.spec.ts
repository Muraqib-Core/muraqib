import { afterEach, describe, expect, test } from "vitest";
import { EnvExampleFixer } from "../../../../../src/agent-v2/fix/fixers/env-example.js";
import type { FixerResult } from "../../../../../src/agent-v2/fix/types.js";
import { createPlan } from "../../../../../src/agent-v2/planner.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../../support.js";

const roots: string[] = [];
function project(files: Record<string, string>): string {
  const root = makeTmpProject("agent-v2-envhidden-");
  roots.push(root);
  writeProjectFile(root, "package.json", JSON.stringify({ name: "t", version: "1.0.0" }));
  for (const [file, content] of Object.entries(files)) writeProjectFile(root, file, content);
  return root;
}
afterEach(() => roots.splice(0).forEach(removeProject));

const read = (name: string): string => `export const v = process.env.${name};\n`;
const HIDDEN = {
  ".muraqibignore": "src/generated.ts\n",
  "src/generated.ts": read("ONLY_IN_IGNORED_FILE"),
  "src/util.test.ts": read("ONLY_IN_TEST_FILE"),
  "tests/helper.ts": read("ONLY_IN_TESTS_DIR"),
  "bench/run.ts": read("ONLY_IN_BENCH"),
};
const HIDDEN_NAMES = ["ONLY_IN_IGNORED_FILE", "ONLY_IN_TEST_FILE", "ONLY_IN_TESTS_DIR", "ONLY_IN_BENCH"];

async function propose(root: string): Promise<{ steps: number; results: FixerResult[] }> {
  const plan = await createPlan({ projectRoot: root });
  const steps = plan.steps.filter((s) => s.fixClass === "env-documentation");
  return { steps: steps.length, results: new EnvExampleFixer().propose(steps, { projectRoot: root, choices: new Map() }) };
}

describe("env-example fixer only documents what EnvDocsGuard reports", () => {
  test("variables read only in an ignored file or a non-production path are not added", async () => {
    const root = project({ ...HIDDEN, "src/app.ts": read("REAL_ONE") });
    const { steps, results } = await propose(root);
    expect(steps).toBeGreaterThan(0);
    const fix = results.find((r): r is Extract<FixerResult, { kind: "fix" }> => r.kind === "fix");
    const content = fix?.fix.edits[0]?.content ?? "";
    expect(content).toContain("REAL_ONE=\n");
    for (const name of HIDDEN_NAMES) expect(content, name).not.toContain(name);
  });

  test("when only hidden variables exist there is no step and no fix", async () => {
    const { steps, results } = await propose(project(HIDDEN));
    expect(steps).toBe(0);
    expect(results).toEqual([]);
  });

  test("a variable also read in a hidden file is documented once, from the visible read", async () => {
    const root = project({ ...HIDDEN, "src/app.ts": read("SHARED_ONE"), "src/util.test.ts": read("SHARED_ONE") });
    const { results } = await propose(root);
    const fix = results.find((r): r is Extract<FixerResult, { kind: "fix" }> => r.kind === "fix");
    expect(fix?.fix.edits[0]?.content.match(/SHARED_ONE=/g)).toHaveLength(1);
  });
});
