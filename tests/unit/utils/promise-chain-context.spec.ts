import { describe, expect, it } from "vitest";
import { maskLiteralsAndComments } from "../../../src/utils/code-mask.js";
import { chainIsConsumed, continuesThenChain, isMicrotaskDeferral, receiverCannotReject } from "../../../src/utils/promise-chain-context.js";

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

describe("receiverCannotReject", () => {
  const cannot = (source: string): boolean => {
    const masked = maskLiteralsAndComments(source);
    return receiverCannotReject(masked, masked.lastIndexOf(".then("));
  };

  it.each([
    "const closing = new Promise((resolve) => { done = resolve; });\nclosing.then((err) => report(err));",
    "const closing = new Promise(resolve => { done = resolve; });\nclosing\n  .then((err) => report(err));",
    "this.ready = new Promise(function (resolve) { this.go = resolve; });\nthis.ready.then(() => start());",
  ])("has no reject path: %s", (source) => {
    expect(cannot(source)).toBe(true);
  });

  it.each([
    "const p = new Promise((resolve, reject) => { run(resolve, reject); });\np.then((v) => use(v));",
    "const p = load();\np.then((v) => use(v));",
    "const other = new Promise((resolve) => { go(resolve); });\np.then((v) => use(v));",
    "const p = new Promise((resolve) => { go(resolve); });\nobj.p.then((v) => use(v));",
  ])("may reject, or is another promise: %s", (source) => {
    expect(cannot(source)).toBe(false);
  });
});

describe("chainIsConsumed: a conditional that is a statement of its own", () => {
  it.each(["ok ? load().then((v) => use(v)) : null;", "ok && load().then((v) => use(v));"])("drops the promise, so it is reported: %s", (source) => {
    expect(consumed(source)).toBe(false);
  });

  it.each(["const r = ok ? cached : load().then((v) => wrap(v));", "return ok ? cached : load().then((v) => wrap(v));"])("one that is assigned or returned hands it on: %s", (source) => {
    expect(consumed(source)).toBe(true);
  });
});
