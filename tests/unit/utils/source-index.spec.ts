import { describe, expect, test } from "vitest";
import { findClosingParen } from "../../../src/utils/bare-call.js";
import { openBracesAt } from "../../../src/utils/enclosing-function.js";
import { anyBrackets, fromEnclosingBraces, memoPerSource } from "../../../src/utils/source-index.js";

/** The straightforward walks the index replaces: the index must answer exactly as they do. */
function walkForward(source: string, open: number, limit: number): number {
  let depth = 0;
  for (let i = open; i < Math.min(source.length, open + limit); i++) {
    if (source[i] === "(") depth++;
    else if (source[i] === ")" && --depth === 0) return i;
  }
  return -1;
}

function walkBack(source: string, offset: number, openers: string, closers: string): number[] {
  const open: number[] = [];
  let closed = 0;
  for (let i = offset - 1; i >= 0; i--) {
    if (closers.includes(source.charAt(i))) closed++;
    else if (openers.includes(source.charAt(i))) {
      if (closed > 0) closed--;
      else open.push(i);
    }
  }
  return open;
}

let seed = 11;
const random = (below: number): number => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return Math.floor((seed / 2147483648) * below);
};
const source = (): string => Array.from({ length: 1 + random(60) }, () => "()[]{}a;\n".charAt(random(9))).join("");

describe("source index", () => {
  test("parentheses and open brackets match a character-by-character walk, balanced or not", () => {
    for (let round = 0; round < 500; round++) {
      const text = source();
      for (let at = 0; at <= text.length; at++) {
        const limit = random(20);
        if (text[at] === "(") expect(findClosingParen(text, at, limit), text).toBe(walkForward(text, at, limit));
        expect(openBracesAt(text, at), text).toEqual(walkBack(text, at, "{", "}"));
        expect(anyBrackets(text).innermost(at), text).toBe(walkBack(text, at, "([{", ")]}")[0] ?? -1);
      }
    }
  });

  test("each brace is judged once per source, however many offsets ask", () => {
    let judged = 0;
    const depthOfMark = fromEnclosingBraces((text, brace) => {
      judged++;
      return text[brace + 1] === "!" ? brace : undefined;
    });
    const text = `{!${"{".repeat(1000)}xxxx`;
    for (let at = text.length - 4; at <= text.length; at++) expect(depthOfMark(text, at)).toBe(0);
    expect(judged).toBe(1001);
    expect(depthOfMark("x", 1)).toBeUndefined();
  });

  test("an answer is kept for its source and dropped for another", () => {
    let computed = 0;
    const count = memoPerSource((text, key: string) => (computed++, text.split(key).length - 1));
    expect([count("aaa", "a"), count("aaa", "a"), count("ab", "a"), count("aaa", "a")]).toEqual([3, 3, 1, 3]);
    expect(computed).toBe(3);
  });
});
