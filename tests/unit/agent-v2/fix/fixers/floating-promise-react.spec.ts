import { afterEach, describe, expect, test } from "vitest";
import { FloatingPromiseFixer } from "../../../../../src/agent-v2/fix/fixers/floating-promise.js";
import type { FixerResult } from "../../../../../src/agent-v2/fix/types.js";
import { createPlan } from "../../../../../src/agent-v2/planner.js";
import type { PlanStep } from "../../../../../src/agent-v2/types.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../../support.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) removeProject(root);
});

/** A project with one source file; returns the root. */
function project(file: string, source: string): string {
  const root = makeTmpProject("agent-v2-fp-react-");
  roots.push(root);
  writeProjectFile(root, "package.json", JSON.stringify({ name: "fp-react", version: "1.0.0" }));
  writeProjectFile(root, file, source);
  return root;
}

/** Plans the project and runs the fixer on its single floating-promise step. */
async function proposeOne(root: string, choices: Map<string, string> = new Map()): Promise<{ result: FixerResult; step: PlanStep }> {
  const plan = await createPlan({ projectRoot: root });
  const steps = plan.steps.filter((step) => step.fixClass === "floating-promise");
  expect(steps).toHaveLength(1);
  const step = steps[0] as PlanStep;
  const [result] = new FloatingPromiseFixer().propose([step], { projectRoot: root, choices });
  return { result: result as FixerResult, step };
}

const content = (result: FixerResult): string => {
  if (result.kind !== "fix") throw new Error(`expected a fix, got ${result.kind}`);
  return result.fix.edits[0]?.content ?? "";
};

describe("floating-promise fixer on .tsx, .mts and .cts", () => {
  test.each(["tsx", "mts", "cts"])("adds await inside an async function in .%s", async (ext) => {
    const root = project(`src/a.${ext}`, "export async function refresh(id: string): Promise<void> {\n  fetch(`/api/${id}`);\n}\n");
    const { result } = await proposeOne(root);
    expect(content(result)).toContain("  await fetch(`/api/${id}`);");
  });

  test("adds await inside an async handler of a component", async () => {
    const root = project("src/a.tsx", "export function B(): JSX.Element {\n  return <button onClick={async () => {\n    fetch('/save');\n  }}>go</button>;\n}\n");
    const { result } = await proposeOne(root);
    expect(content(result)).toContain("    await fetch('/save');");
  });

  test("asks about a plain declared function and can make it async", async () => {
    const root = project("src/a.tsx", "export function warm(): void {\n  fetch('/warm');\n}\n");
    const { result, step } = await proposeOne(root);
    expect(result.kind).toBe("decision");
    const choice = await proposeOne(root, new Map([[step.issueId, "async"]]));
    expect(content(choice.result)).toContain("export async function warm(): Promise<void> {");
    expect(content(choice.result)).toContain("  await fetch('/warm');");
  });

  test("never touches a call inside a useEffect callback", async () => {
    const root = project("src/a.tsx", "import { useEffect } from 'react';\nexport function T(): JSX.Element {\n  useEffect(() => {\n    fetch('/track');\n  }, []);\n  return <p>x</p>;\n}\n");
    const { result } = await proposeOne(root);
    expect(result.kind).toBe("skip");
    expect(result.kind === "skip" ? result.reason : "").toContain("React hook callback");
    expect(result.kind === "skip" ? result.reason : "").toContain("void fetch()");
  });

  test.each(["useCallback", "useMemo", "useLayoutEffect", "useMutation"])("never touches a call inside a %s callback", async (hook) => {
    const root = project("src/a.tsx", `export function T(): JSX.Element {\n  const f = ${hook}(() => {\n    fetch('/track');\n  }, []);\n  return <p>{String(f)}</p>;\n}\n`);
    const { result } = await proposeOne(root);
    expect(result.kind).toBe("skip");
  });

  test("never touches a call inside a JSX prop handler", async () => {
    const root = project("src/a.tsx", "export function L(): JSX.Element {\n  return (\n    <button\n      onClick={() => {\n        fetch('/like');\n      }}\n    >\n      Like\n    </button>\n  );\n}\n");
    const { result } = await proposeOne(root);
    expect(result.kind).toBe("skip");
    expect(result.kind === "skip" ? result.reason : "").toContain("JSX prop handler");
  });

  test("still asks about an ordinary callback in a .tsx file", async () => {
    const root = project("src/a.tsx", "export function f(ids: string[]): void {\n  ids.forEach((id) => {\n    fetch(id);\n  });\n}\n");
    const { result } = await proposeOne(root);
    expect(result.kind).toBe("decision");
  });

  test("a .ts file still asks about a hook callback, but never offers to make it async", async () => {
    const root = project("src/a.ts", "export function useThing(): void {\n  useEffect(() => {\n    fetch('/track');\n  }, []);\n}\n");
    const { result } = await proposeOne(root);
    expect(result.kind).toBe("decision");
    const keys = result.kind === "decision" ? result.decision.options.map((option) => option.key) : [];
    expect(keys).toEqual(["catch", "void"]);
  });

  test("a .ts hook callback refuses a stale \"async\" choice and still accepts void", async () => {
    const root = project("src/a.ts", "export function useThing(): void {\n  useEffect(() => {\n    fetch('/track');\n  }, []);\n}\n");
    const { step } = await proposeOne(root);
    const refused = await proposeOne(root, new Map([[step.issueId, "async"]]));
    expect(refused.result.kind).toBe("skip");
    const voided = await proposeOne(root, new Map([[step.issueId, "void"]]));
    expect(content(voided.result)).toContain("    void fetch('/track');");
  });

  test("a plain function in a .ts file still offers async first", async () => {
    const root = project("src/a.ts", "export function warm(): void {\n  fetch('/warm');\n}\n");
    const { result } = await proposeOne(root);
    const keys = result.kind === "decision" ? result.decision.options.map((option) => option.key) : [];
    expect(keys).toEqual(["async", "catch", "void"]);
  });

  test("the .catch fix still writes TypeScript syntax in a .tsx file", async () => {
    const root = project("src/a.tsx", "export function warm(): void {\n  fetch('/warm');\n}\n");
    const { step } = await proposeOne(root);
    const { result } = await proposeOne(root, new Map([[step.issueId, "catch"]]));
    expect(content(result)).toContain(".catch((error: unknown) => { console.error(error); })");
  });
});

describe("floating-promise fixer on .jsx writes no TypeScript", () => {
  test("adds await inside an async function", async () => {
    const root = project("src/a.jsx", "export async function sync(url) {\n  fetch(url);\n}\n");
    const { result } = await proposeOne(root);
    expect(content(result)).toBe("export async function sync(url) {\n  await fetch(url);\n}\n");
  });

  test("a plain function: async and void are offered, never the TypeScript .catch()", async () => {
    const root = project("src/a.jsx", "export function warm(url) {\n  fetch(url);\n}\n");
    const { result } = await proposeOne(root);
    expect(result.kind).toBe("decision");
    expect(result.kind === "decision" ? result.decision.options.map((option) => option.key) : []).toEqual(["async", "void"]);
  });

  test("making the function async adds no annotation", async () => {
    const root = project("src/a.jsx", "export function warm(url) {\n  fetch(url);\n}\n");
    const { step } = await proposeOne(root);
    const { result } = await proposeOne(root, new Map([[step.issueId, "async"]]));
    expect(content(result)).toBe("export async function warm(url) {\n  await fetch(url);\n}\n");
  });

  test("the .catch choice is refused for a call in plain JavaScript, with a reason that does not blame TypeScript", async () => {
    const root = project("src/a.jsx", "export function warm(url) {\n  fetch(url);\n}\n");
    const { step } = await proposeOne(root);
    const { result } = await proposeOne(root, new Map([[step.issueId, "catch"]]));
    expect(result.kind).toBe("skip");
    const reason = result.kind === "skip" ? result.reason : "";
    expect(reason).toContain("not offered in a plain JavaScript file");
    expect(reason).not.toContain("TypeScript");
  });

  test("a call at module top level is left to the author", async () => {
    const root = project("src/a.jsx", "fetch('/boot');\n");
    const { result } = await proposeOne(root);
    expect(result.kind).toBe("skip");
  });

  test("a call in a React hook callback is left to the author", async () => {
    const root = project("src/a.jsx", "export function T() {\n  useEffect(() => {\n    fetch('/track');\n  }, []);\n}\n");
    const { result } = await proposeOne(root);
    expect(result.kind).toBe("skip");
  });
});
