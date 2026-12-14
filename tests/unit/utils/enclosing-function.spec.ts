import { describe, expect, it } from "vitest";
import { enclosingFunction, insideJsxAttribute, openBracesAt } from "../../../src/utils/enclosing-function.js";
import type { EnclosingFunction } from "../../../src/utils/enclosing-function.js";

/** The statement is marked with `@@` (removed before the source is analysed). */
function at(source: string): { masked: string; offset: number } {
  return { masked: source.replace("@@", ""), offset: source.indexOf("@@") };
}

describe("enclosingFunction", () => {
  it.each<[string, EnclosingFunction, string]>([
    ["an arrow callback", "sync", "useEffect(() => {\n  if (x) {\n    @@go();\n  }\n});"],
    ["an async arrow callback", "async", "useEffect(async () => {\n  @@go();\n});"],
    ["an async arrow with a return type", "async", "const f = async (a: string): Promise<void> => {\n  @@go();\n};"],
    ["an async arrow with one bare parameter", "async", "const f = async x => {\n  @@go();\n};"],
    ["an async arrow with a destructured parameter", "async", "const f = async ({ a, b }: P) => {\n  @@go();\n};"],
    ["an async generic arrow", "async", "const f = async <T,>(x: T) => {\n  @@go();\n};"],
    ["a sync arrow", "sync", "const f = (x) => {\n  @@go();\n};"],
    ["a sync arrow with a bare parameter", "sync", "const f = x => {\n  @@go();\n};"],
    ["an async function declaration", "async", "async function load(a, b) {\n  try {\n    @@go();\n  } catch (e) {}\n}"],
    ["an exported async default function", "async", "export default async function Page() {\n  @@go();\n}"],
    ["a function declaration", "sync", "function load(a) {\n  @@go();\n}"],
    ["a function expression argument", "async", "foo(async function () {\n  @@go();\n});"],
    ["an async method", "async", "class A {\n  async run(): Promise<void> {\n    @@go();\n  }\n}"],
    ["a method", "sync", "class A {\n  run() {\n    @@go();\n  }\n}"],
    ["an async object method", "async", "const o = {\n  async run() {\n    @@go();\n  },\n};"],
    ["an async JSX handler", "async", "<B onClick={async () => {\n  @@go();\n}} />"],
    ["a JSX handler", "sync", "<B onClick={() => {\n  @@go();\n}} />"],
    ["the top level", "none", "start();\n@@go();"],
    ["a block at the top level", "none", "if (a) {\n  @@go();\n}"],
    ["a for loop in an async function", "async", "async function f() {\n  for (const x of xs) {\n    @@go();\n  }\n}"],
    ["an inner sync arrow in an async function", "sync", "async function f() {\n  xs.map((x) => {\n    @@go();\n  });\n}"],
    ["an async function after a finished sync one", "async", "function a() {\n  b();\n}\nasync function c() {\n  @@go();\n}"],
  ])("%s -> %s", (_name, expected, source) => {
    const { masked, offset } = at(source);
    expect(enclosingFunction(masked, offset)).toBe(expected);
  });

  it("works when the file uses CRLF line endings", () => {
    const { masked, offset } = at("async function f() {\r\n  @@go();\r\n}");
    expect(enclosingFunction(masked, offset)).toBe("async");
  });

  it("does not look past the end of the source", () => {
    expect(enclosingFunction("function f() {", 999)).toBe("sync");
    expect(enclosingFunction("", 0)).toBe("none");
  });
});

describe("openBracesAt", () => {
  it("lists the unmatched braces, innermost first", () => {
    const { masked, offset } = at("a {\n  b { c }\n  d {\n    @@x\n  }\n}");
    const open = openBracesAt(masked, offset);
    expect(open).toHaveLength(2);
    expect(open[0]).toBeGreaterThan(open[1] ?? 0);
  });
});

describe("insideJsxAttribute", () => {
  it.each<[string, boolean, string]>([
    ["a handler body", true, "<input onChange={(e) => {\n  @@x();\n}} />"],
    ["a render prop", true, "<List render={() => (\n  @@x\n)} />"],
    ["a plain object literal", false, "const x = {\n  @@y();\n};"],
    ["a function body", false, "function f() {\n  @@y();\n}"],
    ["an element child container", false, "<p>{\n  @@y\n}</p>"],
  ])("%s -> %s", (_name, expected, source) => {
    const { masked, offset } = at(source);
    expect(insideJsxAttribute(masked, offset)).toBe(expected);
  });
});
