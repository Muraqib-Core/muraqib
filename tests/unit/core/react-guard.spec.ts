import { afterEach, describe, expect, it } from "vitest";
import { findAsyncEffects, ReactGuard } from "../../../src/core/react-guard.js";
import { GuardFactory } from "../../../src/core/guard-factory.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

const lines = (source: string): number[] => findAsyncEffects(source).map((use) => use.line);

/** A component that looks like what an AI assistant writes: JSX text with an apostrophe, a JSX comment, a template literal. */
const AI_COMPONENT = [
  "import { useEffect, useState } from 'react';",
  "",
  "export function Dashboard({ userId }: { userId: string }) {",
  "  const [data, setData] = useState<Data | null>(null);",
  "  useEffect(async () => {",
  "    const res = await fetch(`/api/users/${userId}/stats`);",
  "    setData(await res.json());",
  "  }, [userId]);",
  "  return (",
  "    <section>",
  "      {/* don't remove: layout hook */}",
  "      <h1>Here's your dashboard</h1>",
  "      <p>{data ? `${data.count} items` : \"Loading...\"}</p>",
  "    </section>",
  "  );",
  "}",
  "",
].join("\n");

describe("REACT_ASYNC_EFFECT: what is reported", () => {
  it("an async arrow given to useEffect, in a component full of JSX text, comments and templates", () => {
    expect(lines(AI_COMPONENT)).toEqual([5]);
  });

  it("the same bad case after JSX text that holds an apostrophe, a // and a lone backtick", () => {
    const source = [
      "export function Page() {",
      "  const a = <p>Don't stop: see http://example.com and `this</p>;",
      "  useEffect(async () => { await load(); }, []);",
      "  return a;",
      "}",
    ].join("\n");
    expect(lines(source)).toEqual([3]);
  });

  it("useLayoutEffect and useInsertionEffect are reported too (same cleanup contract)", () => {
    const source = "useLayoutEffect(async () => { await a(); });\nuseInsertionEffect(async () => { await b(); });\n";
    expect(findAsyncEffects(source)).toEqual([
      { line: 1, hook: "useLayoutEffect" },
      { line: 2, hook: "useInsertionEffect" },
    ]);
  });

  it.each([
    ["an async function expression", "useEffect(async function () { await a(); }, []);"],
    ["React.useEffect", "React.useEffect(async () => { await a(); }, []);"],
    ["a space before the call paren and the keyword on the next line", "useEffect (\n  async () => {\n    await a();\n  }, []);"],
    ["a generic-free async arrow with a single untyped parameter", "useEffect(async x => { await a(x); });"],
    ["a comment between the paren and the keyword", "useEffect(/* load */ async () => { await a(); }, []);"],
  ])("%s", (_name, source) => {
    expect(findAsyncEffects(source)).toHaveLength(1);
  });

  it("reports the line of the hook call even when the effect starts on a later line", () => {
    expect(lines("const x = 1;\n\nuseEffect(\n  async () => {\n    await a();\n  },\n  [],\n);\n")).toEqual([3]);
  });

  it("every async effect of a file, in order", () => {
    expect(lines("useEffect(async () => {});\nuseEffect(() => {});\nuseEffect(async () => {});\n")).toEqual([1, 3]);
  });

  it("CRLF files (a Windows checkout) give the same lines as LF", () => {
    expect(lines(AI_COMPONENT.replace(/\n/g, "\r\n"))).toEqual(lines(AI_COMPONENT));
  });
});

describe("REACT_ASYNC_EFFECT: traps that are fine", () => {
  it.each([
    ["an async IIFE inside the effect", "useEffect(() => { (async () => { await a(); })(); }, []);"],
    ["an async IIFE with the cleanup returned", "useEffect(() => {\n  (async () => { await a(); })();\n  return () => stop();\n}, []);"],
    ["void run()", "useEffect(() => {\n  async function run() { await a(); }\n  void run();\n}, []);"],
    ["an inner async function called with a catch", "useEffect(() => { const run = async () => { await a(); }; run().catch(report); }, []);"],
    ["an async function defined outside and called inside", "async function load() { await a(); }\nuseEffect(() => { void load(); }, []);"],
    ["a sync callback that returns a cleanup", "useEffect(() => { const id = setInterval(tick, 1000); return () => clearInterval(id); }, []);"],
    ["async passed to useCallback", "const load = useCallback(async () => { await a(); }, []);"],
    ["async passed to useMemo-like hooks", "const p = useMemo(async () => 1, []);"],
    ["a method named useEffect on another object", "player.useEffect(async () => { await a(); });"],
    ["an identifier that merely ends in useEffect", "myuseEffect(async () => { await a(); });\nuseEffectOnce(async () => { await a(); });"],
    ["the call inside a line comment", "// useEffect(async () => { await a(); });"],
    ["the call inside a block comment", "/* useEffect(async () => { await a(); }); */"],
    ["the call inside a string", "const s = \"useEffect(async () => {})\";"],
    ["the call inside a template literal", "const s = `useEffect(async () => {})`;"],
    ["the call inside JSX text", "const el = <code>useEffect(async () =&gt; 1)</code>;"],
    ["a file that declares its own useEffect", "function useEffect(fn: unknown) { return fn; }\nuseEffect(async () => { await a(); });"],
    ["a file with its own useEffect constant", "const useEffect = makeHook();\nuseEffect(async () => { await a(); });"],
  ])("%s", (_name, source) => {
    expect(findAsyncEffects(source)).toEqual([]);
  });

  it("known limit: an async function passed by name is not seen (no type information)", () => {
    expect(findAsyncEffects("async function load() {}\nuseEffect(load, []);")).toEqual([]);
  });

  it("muraqib-ignore-react on the call's line or the line above silences it", () => {
    expect(findAsyncEffects("useEffect(async () => { await a(); }); // muraqib-ignore-react")).toEqual([]);
    expect(findAsyncEffects("// muraqib-ignore-react: legacy\nuseEffect(async () => { await a(); });")).toEqual([]);
    expect(lines("// muraqib-ignore-react\n\nuseEffect(async () => { await a(); });")).toEqual([3]);
  });
});

describe("ReactGuard on a project", () => {
  const roots: string[] = [];
  const project = (files: Record<string, string>): string => {
    const root = makeTmpProject("react-guard-");
    roots.push(root);
    for (const [name, content] of Object.entries(files)) writeProjectFile(root, name, content);
    return root;
  };
  afterEach(() => {
    for (const root of roots.splice(0)) removeProject(root);
  });
  const run = async (root: string) => new ReactGuard(root).execute();

  it("reports a .tsx and a .jsx file as warnings with the file and line, and never a .ts file", async () => {
    const bad = "useEffect(async () => { await a(); }, []);\n";
    const result = await run(project({ "src/A.tsx": `\n${bad}`, "src/b/B.jsx": bad, "src/c.ts": bad, "src/d.js": bad }));
    expect(result.module).toBe("react-guard");
    expect(result.status).toBe("warning");
    expect(result.issues.map((i) => [i.code, i.severity, i.location?.file, i.location?.line])).toEqual([
      ["REACT_ASYNC_EFFECT", "warning", "src/A.tsx", 2],
      ["REACT_ASYNC_EFFECT", "warning", "src/b/B.jsx", 1],
    ]);
  });

  it("is ok when there is nothing to report", async () => {
    const result = await run(project({ "src/A.tsx": "useEffect(() => {}, []);\n" }));
    expect(result.status).toBe("ok");
    expect(result.issues).toEqual([]);
  });

  it("skips tests, fixtures, examples and files in .muraqibignore", async () => {
    const bad = "useEffect(async () => { await a(); }, []);\n";
    const root = project({
      "src/A.test.tsx": bad,
      "src/__tests__/B.tsx": bad,
      "examples/C.tsx": bad,
      "src/legacy/D.tsx": bad,
      "src/E.tsx": bad,
      ".muraqibignore": "src/legacy/\n",
    });
    expect((await run(root)).issues.map((i) => i.location?.file)).toEqual(["src/E.tsx"]);
  });

  it("a .muraqibignore written with CRLF line endings still applies", async () => {
    const root = project({ "src/legacy/D.tsx": "useEffect(async () => {});\n", ".muraqibignore": "# old code\r\nsrc/legacy/\r\n" });
    expect((await run(root)).issues).toEqual([]);
  });

  it("is created by the guard factory when a react project root is given", () => {
    const ctx = { projectRoot: "/tmp", timestamp: 0, environment: "development" as const, nodeVersion: "v20", npmVersion: "10" };
    const names = GuardFactory.create(ctx).createAllGuards({ reactProjectRoot: "p" }).map((g) => g.getModule());
    expect(names).toEqual(["memory-guard", "compatibility-guard", "react-guard"]);
  });
});
