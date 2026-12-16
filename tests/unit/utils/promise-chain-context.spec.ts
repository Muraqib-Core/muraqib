import { describe, expect, it } from "vitest";
import { maskLiteralsAndComments } from "../../../src/utils/code-mask.js";
import { chainIsConsumed, continuesThenChain, isMicrotaskDeferral } from "../../../src/utils/promise-chain-context.js";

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

describe("chainIsConsumed: one-line control bodies and arrow bodies", () => {
  it.each([
    "if (watcher) return watcher.stop().then(() => done());",
    "if (a) { x(); } else if (b) return b.stop().then(() => done());",
    "const o = { load: () => load().then((v) => wrap(v)) };",
    "run(() =>\n  load().then((v) => wrap(v)));",
  ])("hands the promise on: %s", (source) => {
    expect(consumed(source)).toBe(true);
  });

  it.each([
    "if (watcher) watcher.stop().then(() => done());",
    "if (ready) { load().then((v) => use(v)); }",
    "while (more()) poll().then((v) => use(v));",
  ])("still reports a chain that nobody receives: %s", (source) => {
    expect(consumed(source)).toBe(false);
  });
});

describe("continuesThenChain", () => {
  const continues = (source: string): boolean => {
    const masked = maskLiteralsAndComments(source);
    return continuesThenChain(masked, masked.lastIndexOf(".then("));
  };

  it.each(["load()\n  .then((a) => a, () => null)\n  .then((b) => b);", "load().then(first).then(second);"])("follows another .then: %s", (source) => {
    expect(continues(source)).toBe(true);
  });

  it.each(["load().catch(log).then(second);", "load().finally(done).then(second);", "Promise.all([a, b]).then(second);", "load().then(second);"])(
    "starts a chain of its own: %s",
    (source) => {
      expect(continues(source)).toBe(false);
    },
  );
});

describe("isMicrotaskDeferral", () => {
  const deferral = (source: string): boolean => {
    const masked = maskLiteralsAndComments(source);
    return isMicrotaskDeferral(masked, masked.lastIndexOf(".then("));
  };

  it.each(["Promise.resolve().then(() => flush());", "Promise.resolve()\n  .then(() => flush());"])("is a deferral: %s", (source) => {
    expect(deferral(source)).toBe(true);
  });

  it.each(["Promise.resolve(load(a, b)).then(use);", "Promise.resolve(value).then(use);", "fetchAll().then(use);", "MyPromise.resolve().then(use);", "Promise.reject(e).then(use);"])(
    "is a real request or something else: %s",
    (source) => {
      expect(deferral(source)).toBe(false);
    },
  );
});

describe("chainIsConsumed: a line that starts with `:` or `?`", () => {
  it("reads the arms of a ternary written on several lines as one expression", () => {
    const source = "const rows = isRoot\n  ? tree\n  : await tree.find(path).then((r) => r[0]);";
    expect(consumed(source)).toBe(true);
  });

  it("does it for a `?` arm too", () => {
    expect(consumed("const rows = isRoot\n  ? load().then((r) => r[0])\n  : null;")).toBe(true);
  });

  it("still ends a statement before an unrelated line", () => {
    expect(consumed("const a = 1\nload().then((r) => use(r));")).toBe(false);
  });
});
