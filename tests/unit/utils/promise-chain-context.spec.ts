import { describe, expect, it } from "vitest";
import { maskLiteralsAndComments } from "../../../src/utils/code-mask.js";
import { chainIsConsumed } from "../../../src/utils/promise-chain-context.js";

/** Whether the promise of the last `.then(` in `source` is handed on by the surrounding code. */
function consumed(source: string): boolean {
  const masked = maskLiteralsAndComments(source);
  return chainIsConsumed(masked, masked.lastIndexOf(".then("));
}

describe("chainIsConsumed: how far back the statement start is searched", () => {
  it("finds a `return` that is far above a long chain", () => {
    const body = "  .then((x) => x + 1)\n".repeat(400);
    expect(consumed(`function f() {\n  return load()\n${body}  .then((y) => y);\n}`)).toBe(true);
  });

  it("still reports a bare statement after a long chain's body", () => {
    const filler = "  step();\n".repeat(400);
    expect(consumed(`function f() {\n${filler}  load()\n  .then((y) => y);\n}`)).toBe(false);
  });
});
