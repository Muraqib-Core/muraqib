import { describe, expect, it } from "vitest";
import { createSourceView } from "../../../../src/core/security-patterns/source-view.js";

describe("SourceView", () => {
  it("counts lines the same in an LF and a CRLF file", () => {
    const lf = "const a = 1;\nconst b = 2;\nfoo();\n";
    const crlf = lf.replace(/\n/g, "\r\n");
    expect(createSourceView(crlf, "a.ts").lineAt(crlf.indexOf("foo"))).toBe(createSourceView(lf, "a.ts").lineAt(lf.indexOf("foo")));
    expect(createSourceView(lf, "a.ts").lineAt(lf.indexOf("foo"))).toBe(3);
  });

  it("tells code from strings and comments", () => {
    const text = 'call("in string"); // in comment\nreal();';
    const view = createSourceView(text, "a.js");
    expect(view.isCode(text.indexOf("call"))).toBe(true);
    expect(view.isCode(text.indexOf("in string"))).toBe(false);
    expect(view.isCode(text.indexOf("in comment"))).toBe(false);
    expect(view.isCode(text.indexOf("real"))).toBe(true);
  });

  it("splits call arguments at top-level commas only and ignores parentheses inside strings", () => {
    const text = 'run(a, f(b, c), ")", { x: [1, 2] });';
    const view = createSourceView(text, "a.ts");
    const spans = view.callArguments(text.indexOf("(")) ?? [];
    expect(spans.map((span) => text.slice(span.start, span.end).trim())).toEqual(["a", "f(b, c)", '")"', "{ x: [1, 2] }"]);
  });

  it("returns nothing for a call that is never closed", () => {
    const text = "run(a, b";
    expect(createSourceView(text, "a.ts").callArguments(text.indexOf("("))).toBeUndefined();
  });

  it("keeps template expressions as code and the template text as text", () => {
    const text = "q(`SELECT ${id} FROM t`);";
    const view = createSourceView(text, "a.ts");
    const [span] = view.callArguments(text.indexOf("(")) ?? [];
    expect(span).toBeDefined();
    expect(view.codeRuns(span as { start: number; end: number })).toEqual(["id"]);
    expect(view.codeText(span as { start: number; end: number })).not.toContain("SELECT");
  });

  it("finds the enclosing brace and the previous significant character, over several lines and CRLF", () => {
    const text = "const o = flag ?\r\n  {\r\n    x: 1,\r\n  } : null;";
    const view = createSourceView(text, "a.ts");
    const brace = view.enclosingBrace(text.indexOf("x:"));
    expect(brace).toBe(text.indexOf("{"));
    expect(text.charAt(view.previousSignificant(brace ?? 0) ?? 0)).toBe("?");
  });

  it("blanks JSX text so an apostrophe or a slash in a component cannot hide code", () => {
    const text = "export const A = () => <p>Don't see http://x.io</p>;\nrun(secret);";
    const view = createSourceView(text, "a.tsx");
    expect(view.isCode(text.indexOf("run("))).toBe(true);
    expect(view.lineAt(text.indexOf("run("))).toBe(2);
  });
});
