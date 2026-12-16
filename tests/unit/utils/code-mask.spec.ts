import { describe, it, expect } from "vitest";
import { maskLiteralsAndComments } from "../../../src/utils/code-mask.js";

describe("maskLiteralsAndComments", () => {
  it("preserves length and line breaks", () => {
    const src = "const a = 'x';\n// note\n/* b\nc */ const d = `e\nf`;\n";
    const out = maskLiteralsAndComments(src);
    expect(out).toHaveLength(src.length);
    expect(out.split("\n")).toHaveLength(src.split("\n").length);
  });

  it("blanks single and double quoted strings but keeps the quotes", () => {
    expect(maskLiteralsAndComments(`f('a.then(b)', "c.then(d)")`)).toBe(`f('${" ".repeat(9)}', "${" ".repeat(9)}")`);
  });

  it("handles escapes inside strings", () => {
    const out = maskLiteralsAndComments(String.raw`x = 'it\'s .then(' + y`);
    expect(out).not.toContain(".then(");
    expect(out.endsWith("+ y")).toBe(true);
  });

  it("blanks line and block comments", () => {
    const out = maskLiteralsAndComments("a(); // fetch(x)\n/* new Promise( */ b();");
    expect(out).not.toContain("fetch");
    expect(out).not.toContain("Promise");
    expect(out).toContain("a();");
    expect(out).toContain("b();");
  });

  it("blanks template text across lines", () => {
    const out = maskLiteralsAndComments("const s = `\nnavigator.clipboard.writeText(t).then(done);\n`;\nreal();");
    expect(out).not.toContain(".then(");
    expect(out).toContain("real();");
  });

  it("keeps ${} expressions as code, including nested braces and templates", () => {
    const out = maskLiteralsAndComments("`text ${ fn({ a: 1 }) } more ${ `in ${deep()}` } end`; after();");
    expect(out).toContain("fn({ a: 1 })");
    expect(out).toContain("deep()");
    expect(out).not.toContain("text");
    expect(out).not.toContain("more");
    expect(out).toContain("after();");
  });

  it("recovers at a line break from an unterminated quote (regex literal)", () => {
    const out = maskLiteralsAndComments("const r = /'/;\nrealCall();");
    expect(out).toContain("realCall();");
  });

  it("handles escaped backticks and line continuations in templates", () => {
    const out = maskLiteralsAndComments("`a \\` .then( \\\nb`; z();");
    expect(out).not.toContain(".then(");
    expect(out).toContain("z();");
  });
});

describe("maskLiteralsAndComments: regular expression literals", () => {
  it("does not let a backtick in a regex open a template that swallows the next lines", () => {
    const out = maskLiteralsAndComments("const re = /`/;\nsave();\nconst x = 1;");
    expect(out).toContain("save();");
    expect(out).toContain("const x = 1;");
  });

  it("does not let a quote in a regex open a string", () => {
    const out = maskLiteralsAndComments("const q = url.replace(/[\"'`]/g, ''); save();");
    expect(out).toContain("save();");
  });

  it("keeps the length and blanks the regex body", () => {
    const src = "x = /a\\/b[/]c/gi.test(v);";
    const out = maskLiteralsAndComments(src);
    expect(out).toHaveLength(src.length);
    expect(out).not.toContain("b[");
    expect(out).toContain(".test(v);");
  });

  it("does not hide a `//` inside a regex as a comment start", () => {
    expect(maskLiteralsAndComments("const re = /\\/\\//; run();")).toContain("run();");
  });

  it("reads a slash after an identifier, a number or a closing bracket as a division", () => {
    const out = maskLiteralsAndComments("const r = a / b / c; const s = (a + b) / 2; const t = x[0] / 3; go();");
    expect(out).toBe("const r = a / b / c; const s = (a + b) / 2; const t = x[0] / 3; go();");
  });

  it("reads a regex after return and typeof", () => {
    expect(maskLiteralsAndComments("function f(s) { return /`/.test(s); }\nok();")).toContain("ok();");
  });

  it("leaves JSX closing tags alone", () => {
    expect(maskLiteralsAndComments("const el = <b>x</b>; const y = <i>z</i>; done();")).toContain("done();");
  });
});
