import ts from "typescript";
import { describe, expect, test } from "vitest";
import { AsyncEffectFixer } from "../../../../../src/agent-v2/fix/fixers/async-effect.js";
import type { ConsoleMethod } from "../../../../../src/agent-v2/fix/console-rule.js";
import type { PlanStep } from "../../../../../src/agent-v2/types.js";
import { put, tmp } from "../helpers.js";

const fixer = new AsyncEffectFixer();

function run(source: string, line = 1, file = "src/a.tsx", log?: ConsoleMethod): string {
  const root = tmp("effect-fix-");
  put(root, file, source);
  const [result] = fixer.propose([{ issueId: "i", file, line } as PlanStep], { projectRoot: root, choices: new Map(), ...(log === undefined ? {} : { consoleMethod: () => log }) });
  if (result?.kind === "fix") return result.fix.edits[0]?.content ?? "";
  return result?.kind === "skip" ? `skip: ${result.reason}` : "decision";
}

const parses = (source: string): boolean => (ts.transpileModule(source, { reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.Preserve }, fileName: "a.tsx" }).diagnostics ?? []).length === 0;

describe("async effect fixer", () => {
  test("rewrites a block body and keeps the dependencies", () => {
    expect(run("useEffect(async () => {\n  await load(id);\n}, [id]);\n")).toBe(
      "useEffect(() => {\n  const runEffect = async () => {\n    await load(id);\n  };\n  runEffect().catch((error: unknown) => { console.error(error); });\n}, [id]);\n"
    );
  });

  test("keeps CRLF, deeper indentation and the text of a multi-line template", () => {
    const out = run("function C() {\r\n    useEffect(async () => {\r\n        log(`a\r\nb`);\r\n    }, []);\r\n}\r\n", 2);
    expect(out).toContain("        const runEffect = async () => {\r\n            log(`a\r\nb`);\r\n        };\r\n");
    expect(out.replace(/\r\n/g, "")).not.toContain("\n");
    expect(parses(out)).toBe(true);
  });

  test.each([
    "useEffect(async () => { await load(); }, []);",
    "React.useLayoutEffect(async function () { await load(); }, []);",
    "useEffect(async (): Promise<void> => {\n  if (!id) return;\n  await load();\n  const f = () => { return 1; };\n}, []);",
    "useEffect(async () => {}, []);",
  ])("produces code that parses for %j", (source) => {
    const out = run(source);
    expect(out).toContain("runEffect().catch(");
    expect(parses(out)).toBe(true);
  });

  test("a .jsx file gets no type annotation, and console.warn when lint asks for it", () => {
    expect(run("useEffect(async () => { await load(); }, []);", 1, "src/a.jsx", "warn")).toContain("catch((error) => { console.warn(error); })");
  });

  test.each([
    ["a returned cleanup", "useEffect(async () => { return () => stop(); }, []);"],
    ["a returned value in a branch", "useEffect(async () => { if (a) { return null; } }, []);"],
    ["an expression body", "useEffect(async () => load(), []);"],
    ["parameters", "useEffect(async (signal) => { await load(signal); }, []);"],
    ["a named function", "useEffect(async function go() { await go(); }, []);"],
    ["this", "useEffect(async function () { await this.load(); }, []);"],
    ["the inner name in use", "useEffect(async () => { await runEffect(); }, []);"],
    ["two effects on the line", "useEffect(async () => {}); useEffect(async () => {});"],
    ["no longer async", "useEffect(() => {}, []);"],
  ])("leaves %s", (_name, source) => {
    expect(run(source)).toMatch(/^skip: /);
  });

  test("leaves it when lint forbids console", () => {
    expect(run("useEffect(async () => { await load(); }, []);", 1, "src/a.tsx", "forbidden")).toMatch(/forbids console/);
  });
});
