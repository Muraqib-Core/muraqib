import { describe, expect, it } from "vitest";
import { maskLiteralsAndComments } from "../../../src/utils/code-mask.js";
import { blankJsxText, mayContainJsx } from "../../../src/utils/jsx-text.js";
import { classifyCode, commentOnlyLines, KIND_CODE } from "../../../src/utils/source-code-mask.js";

/** The code of a line after the JSX pre-pass and the line masker, trimmed. */
const visible = (source: string): string[] => maskLiteralsAndComments(blankJsxText(source)).split("\n").map((l) => l.trim());
/** The same source masked WITHOUT the pre-pass: shows what the pre-pass fixes. */
const rawVisible = (source: string): string[] => maskLiteralsAndComments(source).split("\n").map((l) => l.trim());
const AFTER = "fetch('/after');";
const AFTER_MASKED = "fetch('      ');";

describe("mayContainJsx", () => {
  it.each(["a.tsx", "a.jsx", "a.js", "a.mjs", "a.cjs", "src/App.TSX"])("%s may contain JSX", (f) => expect(mayContainJsx(f)).toBe(true));
  it.each(["a.ts", "a.mts", "a.cts", "src/a.TS"])("%s cannot", (f) => expect(mayContainJsx(f)).toBe(false));
});

describe("blankJsxText keeps length and line breaks", () => {
  it.each([
    "const a = <p>Don't</p>;\n",
    "const a = (\n  <div>\n    text\n    <b>x</b>\n  </div>\n);\n",
    "no jsx at all\n",
    "",
    "<>\n  hello\n</>",
    "const a = <input value='a' />;",
  ])("%j", (source) => {
    const out = blankJsxText(source);
    expect(out).toHaveLength(source.length);
    expect(out.split("\n").length).toBe(source.split("\n").length);
  });
});

describe("JSX text that used to corrupt masking", () => {
  it.each([
    ["an apostrophe", `const a = <p>Don't</p>; ${AFTER}`],
    ["two apostrophes on one line", `const a = <p>It's</p>; const b = <p>can't</p>; ${AFTER}`],
    ["an apostrophe over several lines", `const a = (\n  <p>\n    Don't do it.\n  </p>\n); ${AFTER}`],
    ["a url (// in text)", `const a = <a>http://x.io</a>; ${AFTER}`],
    ["// then text", `const a = <p>see // not a comment</p>; ${AFTER}`],
    ["a glob (/* in text)", `const a = (\n  <code>src/**/*.ts</code>\n);\n${AFTER}`],
    ["a lone /* in text", `const a = (\n  <p>use a /* wildcard</p>\n);\n${AFTER}\n// end */`],
    ["a lone backtick", `const a = (\n  <p>press \` to open</p>\n);\n${AFTER}\nconst b = \`x\`;`],
    ["a lone double quote", `const a = (\n  <p>say " to start</p>\n);\n${AFTER}`],
    ["closing tags on one line", `const a = <b>x</b>; ${AFTER} const c = <i>y</i>;`],
    ["text with a slash and an angle", `const a = <p>a / b</p>; ${AFTER}`],
    ["a fragment", `const a = <>\n  Don't\n</>;\n${AFTER}`],
    ["nested elements", `const a = <div><p>it's</p><span>don't</span></div>;\n${AFTER}`],
    ["text next to an expression", `const a = <p>Don't {name} it's</p>;\n${AFTER}`],
    ["an apostrophe in a text-only line of a map", `const a = items.map((i) => (\n  <li key={i}>\n    Don't\n  </li>\n));\n${AFTER}`],
  ])("%s does not hide the code after it", (_name, source) => {
    expect(visible(source).filter((l) => l.includes(AFTER_MASKED))).toHaveLength(1);
  });

  it("without the pre-pass the same cases do corrupt (the regression is real)", () => {
    expect(rawVisible(`const a = (\n  <p>use a /* wildcard</p>\n);\n${AFTER}\n// end */`)).not.toContain(AFTER_MASKED);
    expect(rawVisible(`const a = (\n  <p>press \` to open</p>\n);\n${AFTER}\nconst b = \`x\`;`)).not.toContain(AFTER_MASKED);
  });

  it("a block comment opened by JSX text cannot swallow the rest of the file", () => {
    const lines = ["export const A = () => (", "  <p>unmatched /* in text</p>", ");", ...Array.from({ length: 30 }, (_, i) => `run${i}();`)];
    const out = visible(lines.join("\n"));
    for (let i = 0; i < 30; i++) expect(out).toContain(`run${i}();`);
  });

  it("a lone backtick cannot swallow the rest of the file", () => {
    const lines = ["export const A = () => (", "  <p>press ` here</p>", ");", ...Array.from({ length: 30 }, (_, i) => `run${i}();`)];
    const out = visible(lines.join("\n"));
    for (let i = 0; i < 30; i++) expect(out).toContain(`run${i}();`);
  });
});

describe("what the pre-pass must keep working", () => {
  it("keeps the code of an expression container next to text", () => {
    expect(visible("const a = <p>Don't {await save(1)} it's</p>;")[0]).toContain("{await save(1)}");
  });

  it("masks a JSX comment as a comment", () => {
    const out = visible("const a = (\n  <div>\n    {/* note: don't */}\n    <span/>\n  </div>\n);\nfetch('/after');");
    expect(out.join("\n")).not.toContain("note");
    expect(out).toContain(AFTER_MASKED);
  });

  it("keeps attribute strings as strings (masked) and does not blank them as text", () => {
    const out = visible(`const a = <a href="/x?a=1&b='2'" title='say "hi"'>t</a>; ${AFTER}`);
    expect(out[0]).toContain(AFTER_MASKED);
    expect(out[0]).toContain("<a href=");
  });

  it("arrow functions in props stay code", () => {
    const out = visible("const a = <button onClick={() => { fetch('/click'); }}>go it's</button>;\nfetch('/after');");
    expect(out[0]).toContain("fetch('      ')");
    expect(out).toContain(AFTER_MASKED);
  });

  it("a template literal with JSX inside an expression", () => {
    const out = visible("const a = `<div>${x ? <b>it's</b> : ''}</div>`;\nfetch('/after');");
    expect(out).toContain(AFTER_MASKED);
  });

  it.each([
    ["a generic arrow with a comma", "const f = <T,>(x: T) => x;\nconst g = <p>it's</p>;\nfetch('/after');"],
    ["a generic arrow with extends", "const f = <T extends object>(x: T) => x;\nfetch('/after');"],
    ["a comparison", "const ok = a < b && c > d;\nfetch('/after');"],
    ["a generic call", "const s = useState<string>('a');\nfetch('/after');"],
    ["a less-than in a loop", "for (let i = 0; i <n; i++) {}\nfetch('/after');"],
    ["a shift", "const x = 1 << 4;\nfetch('/after');"],
    ["a type alias with a generic function type", "type F = <T>(x: T) => T;\nconst y = <div>it's</div>;\nfetch('/after');"],
    ["an array of generics", "const m: Map<string, Array<number>> = new Map();\nfetch('/after');"],
  ])("%s is not mistaken for JSX", (_name, source) => {
    expect(visible(source)).toContain(AFTER_MASKED);
  });

  it("an unclosed element leaves the source as it was", () => {
    const source = "type F = <T>(x: T) => T;\nconst s = 'it';\n";
    expect(blankJsxText(source)).toBe(source);
  });

  it("JSX after return, =>, && and ? : is found", () => {
    const source = [
      "function A() { return <p>Don't</p>; }",
      "const B = () => <p>it's</p>;",
      "const C = ok && <p>can't</p>;",
      "const D = ok ? <p>won't</p> : <p>don't</p>;",
      AFTER,
    ].join("\n");
    expect(visible(source)).toContain(AFTER_MASKED);
  });

  it.each([
    ["return", "function A() { return <p>NEEDLE</p>; }"],
    ["an arrow", "const B = () => <p>NEEDLE</p>;"],
    ["an arrow with the tag on the next line", "const B = () =>\n  <p>NEEDLE</p>;"],
    ["&&", "const C = ok && <p>NEEDLE</p>;"],
    ["a ternary branch", "const D = ok ? <p>NEEDLE</p> : <p>other</p>;"],
    ["a ternary else", "const D = ok ? <p>other</p> : <p>NEEDLE</p>;"],
    ["a call argument", "render(<p>NEEDLE</p>, root);"],
    ["an array", "const L = [<p key='a'>NEEDLE</p>];"],
    ["a property value", "const o = { view: <p>NEEDLE</p> };"],
    ["an assignment", "x = <p>NEEDLE</p>;"],
    ["export default", "export default <p>NEEDLE</p>;"],
    ["an expression container", "const a = <div>{ok && <p>NEEDLE</p>}</div>;"],
    ["a prop", "const a = <Layout header={<h1>NEEDLE</h1>} />;"],
    ["a fragment", "const a = <>NEEDLE</>;"],
    ["a member tag", "const a = <Ui.Button>NEEDLE</Ui.Button>;"],
  ])("the text after %s is blanked", (_name, source) => {
    expect(blankJsxText(source)).not.toContain("NEEDLE");
  });

  it("blanks text only, never code outside JSX", () => {
    const source = "const a = 'x';\nfunction f() {\n  return 1;\n}\n";
    expect(blankJsxText(source)).toBe(source);
  });
});

describe("classifyCode sees closing tags as tags, not regex", () => {
  it.each([
    ["two closing tags on one line", "const a = <b>x</b>; fetch('/same'); const c = <i>y</i>;"],
    ["a closing tag then a call", "const a = <div><b>x</b>{save(1)}<i>y</i></div>;"],
  ])("%s", (_name, source) => {
    const kinds = classifyCode(blankJsxText(source));
    const at = source.search(/fetch|save/);
    expect(kinds[at]).toBe(KIND_CODE);
  });

  it("a real regex after = is still a regex", () => {
    const kinds = classifyCode("const r = /ab+c/g; run();");
    expect(kinds[11]).not.toBe(KIND_CODE);
    expect(kinds[kinds.length - 3]).toBe(KIND_CODE);
  });

  it("comment-only lines ignore JSX text that looks like a comment", () => {
    const source = "const a = (\n  <p>\n    // not a comment\n  </p>\n);\n";
    expect([...commentOnlyLines(blankJsxText(source))]).toEqual([]);
    expect([...commentOnlyLines(source)]).toEqual([3]);
  });

  it("a real comment line is still a comment", () => {
    expect([...commentOnlyLines(blankJsxText("const a = <p>x</p>;\n// real\n"))]).toEqual([2]);
  });
});

describe("robustness", () => {
  it("finishes on a large file with no JSX closing", () => {
    const source = `${"const a = b < c;\n".repeat(20_000)}<div>`;
    const start = performance.now();
    blankJsxText(source);
    expect(performance.now() - start).toBeLessThan(1500);
  });

  it("finishes on many false starts", () => {
    const source = "type F = <T>(x: T) => T;\n".repeat(2000);
    const start = performance.now();
    expect(blankJsxText(source)).toBe(source);
    expect(performance.now() - start).toBeLessThan(2500);
  });

  it("never throws on odd input", () => {
    for (const s of ["<", "<>", "</", "<a", "<a b='", "<a {", "<a>{", "{<", "`${<a>", "<a>`", "/*<a>", "//<a>\n<b>x</b>"]) {
      expect(() => blankJsxText(s)).not.toThrow();
    }
  });
});

describe("work budget for opening tags that are not JSX", () => {
  const falseStarts = (count: number): string => "type F = <T>(x: T) => T;\n".repeat(count);
  const jsxLine = "const a = <p>it's text</p>;\n";

  /** Opening tags that never end. They do not nest, so only the work budget stops each one reading to the end of the file. */
  const unclosedTags = (count: number): string => "const a = <b c;\n".repeat(count);

  /**
   * How many characters `blankJsxText` reads from `source`. The scanner reads each one with `charAt`, so the count is the
   * work it does: the same on every machine and in every run, unlike a time.
   */
  const charactersRead = (source: string): number => {
    const original = Object.getOwnPropertyDescriptor(String.prototype, "charAt");
    if (original === undefined) throw new Error("String.prototype.charAt is missing");
    const charAt = String.prototype.charAt;
    let reads = 0;
    Object.defineProperty(String.prototype, "charAt", {
      ...original,
      value(this: string, index: number): string {
        reads++;
        return charAt.call(this, index);
      },
    });
    try {
      blankJsxText(source);
    } finally {
      Object.defineProperty(String.prototype, "charAt", original);
    }
    return reads;
  };

  it("finishes a pathological file quickly and returns text of the same length", () => {
    const source = falseStarts(4000);
    const start = performance.now();
    const out = blankJsxText(source);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(out).toHaveLength(source.length);
    expect(out).toBe(source);
  });

  it("below the budget the JSX after many false starts is still blanked, as before", () => {
    const source = falseStarts(100) + jsxLine;
    const out = blankJsxText(source);
    expect(out).toHaveLength(source.length);
    expect(out).not.toContain("it's text");
    expect(out.endsWith("const a = <p>         </p>;\n")).toBe(true);
    expect(out.slice(0, -jsxLine.length)).toBe(falseStarts(100));
  });

  it("above the budget later `<` are treated as not JSX, like an element that is never closed", () => {
    const source = falseStarts(400) + jsxLine;
    const out = blankJsxText(source);
    expect(out).toHaveLength(source.length);
    expect(out).toBe(source);
  });

  it.each([
    ["false starts, which nest", falseStarts],
    ["tags that never end, which only the budget stops", unclosedTags],
  ])("the work grows far less than quadratically with the number of %s", (_name, sourceOf) => {
    const small = charactersRead(sourceOf(1000));
    const large = charactersRead(sourceOf(4000));
    // Every character is read at least once. Fewer reads mean the scanner stopped using `charAt` and nothing is measured.
    expect(small).toBeGreaterThan(sourceOf(1000).length);
    expect(large).toBeGreaterThan(sourceOf(4000).length);
    // Four times the input: linear is at most 4, quadratic is 16.
    expect(large / small).toBeLessThan(5);
  });
});
