import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ASYNC_RULE_EXTENSIONS_BY_CODE, performAsyncAudit } from "../../../src/core/async-guard.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "async-then-js-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function findings(files: Record<string, string>): { code: string; file: string; severity: string }[] {
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return performAsyncAudit(dir).findings.map((f) => ({ code: f.code, file: f.file ?? "", severity: f.severity }));
}
const codes = (files: Record<string, string>): string[] => findings(files).map((f) => f.code);

const BARE_CHAIN = "const db = require('./db');\ndb.connect().then(() => {\n  start();\n});\n";

describe("plain JavaScript is read by the promise-chain rule", () => {
  it.each(["js", "mjs", "cjs"])("an unhandled chain in .%s is a warning", (ext) => {
    expect(findings({ [`src/a.${ext}`]: BARE_CHAIN })).toEqual([{ code: "ASYNC_THEN_WITHOUT_CATCH", file: `src/a.${ext}`, severity: "warning" }]);
  });

  it.each([
    ["a Cypress command", "cy.window().then((win) => {\n  win.x = 1;\n});\n"],
    ["a Protractor command", "browser.get(url).then(() => {\n  ready();\n});\n"],
    ["a chain with a rejection handler", "load().then(use, log);\n"],
  ])("does not report %s", (_name, body) => {
    expect(codes({ "src/a.js": body })).toEqual([]);
  });

  it("reports a chain that follows a Cypress statement", () => {
    expect(codes({ "src/a.js": "cy.visit('/');\nload().then(use);\n" })).toEqual(["ASYNC_THEN_WITHOUT_CATCH"]);
  });
});

describe("ASYNC_THEN_WITHOUT_CATCH: the shapes the detector now reads ", () => {
  it("reports a chain nobody handles, as a warning", () => {
    expect(findings({ "src/a.ts": BARE_CHAIN })).toEqual([{ code: "ASYNC_THEN_WITHOUT_CATCH", file: "src/a.ts", severity: "warning" }]);
  });

  it("reports it in a sync callback and at module top level too (the fix is a .catch, not an await)", () => {
    expect(codes({ "src/a.ts": "app.get('/a', function (req, res) {\n  load().then((x) => res.json(x));\n});\nload().then(use);\n" })).toEqual(["ASYNC_THEN_WITHOUT_CATCH", "ASYNC_THEN_WITHOUT_CATCH"]);
  });

  it.each([
    ["handled by a .catch", "load().then(use).catch(log);\n"],
    ["handled by a two-argument then", "load().then(use, log);\n"],
    ["handled by a handler on an earlier then of the same chain", "load()\n  .then(use, log)\n  .then(done);\n"],
    ["returned", "function f() {\n  return load().then(use);\n}\n"],
    ["a one-line if with return", "function f() {\n  if (w) return w.stop().then(done);\n}\n"],
    ["an arrow body", "const o = { load: () => load().then(use) };\n"],
    ["a ternary arm on its own line", "const rows = root\n  ? tree\n  : await tree.find(p).then((r) => r[0]);\n"],
    ["a microtask deferral", "Promise.resolve().then(() => flush());\n"],
    ["a promise with no reject path", "const closing = new Promise((resolve) => { done = resolve; });\nclosing.then((err) => report(err));\n"],
  ])("does not report a chain that is %s", (_name, body) => {
    expect(codes({ "src/a.ts": body })).toEqual([]);
  });

  it("judges a chain once: an unhandled one gives one finding, however many .then it has", () => {
    expect(codes({ "src/a.ts": "load()\n  .then(a)\n  .then(b)\n  .then(c);\n" })).toEqual(["ASYNC_THEN_WITHOUT_CATCH"]);
  });

  it("still reports Promise.resolve(value).then, which may hold a rejected promise", () => {
    expect(codes({ "src/a.ts": "Promise.resolve(value).then(use);\n" })).toEqual(["ASYNC_THEN_WITHOUT_CATCH"]);
  });

  it("finds a chain that follows a regex literal holding a backtick", () => {
    expect(codes({ "src/a.ts": "const ticks = /`/;\nload().then(use);\n" })).toEqual(["ASYNC_THEN_WITHOUT_CATCH"]);
  });

  it("reads JSX text with an apostrophe in .tsx without losing the chain after it", () => {
    const source = "export function C() {\n  return <p>Don't stop</p>;\n}\nload().then(use);\n";
    expect(codes({ "src/C.tsx": source })).toEqual(["ASYNC_THEN_WITHOUT_CATCH"]);
  });
});

describe("the other async rules on .js, .mjs and .cjs", () => {
  const REPORTED: Record<string, [string, string]> = {
    "a dropped Promise.all": ["async function run() {\n  Promise.all([a(), b()]);\n}\n", "ASYNC_MISSING_AWAIT"],
    "a bare fetch": ["async function run() {\n  fetch('/x');\n}\n", "ASYNC_FLOATING_PROMISE"],
    "a bare new Promise": ["function f() {\n  new Promise((resolve, reject) => {\n    run(resolve, reject);\n  });\n}\n", "ASYNC_UNHANDLED_PROMISE"],
  };

  it.each(Object.entries(REPORTED))("%s is reported as a warning", (_name, [body, code]) => {
    for (const ext of ["js", "mjs", "cjs"]) {
      const file = `src/${code}.${ext}`;
      expect(findings({ [file]: body }).filter((f) => f.file === file && f.code === code).map((f) => f.severity)).toEqual(["warning"]);
    }
  });

  it("does not report a top-level main() in CommonJS, where await is a syntax error", () => {
    expect(codes({ "src/main.cjs": "async function main() {}\nmain();\n" })).toEqual([]);
  });

  it("does not report a callback pyramid: that heuristic stays on TypeScript", () => {
    const body = "function f(callback) {\n  db.query(sql, (err, result) => { if (err) callback(err); else callback(null, g(h(result)))) });\n}\n";
    expect(codes({ "src/p.js": body })).toEqual([]);
    expect(codes({ "src/p.ts": body })).toEqual(["ASYNC_CALLBACK_HELL"]);
  });
});

describe("the extension of each async rule, as the not-analysed notice reads it", () => {
  it("lists plain JavaScript for every async rule except the callback-pyramid heuristic", () => {
    const onJavaScript = Object.entries(ASYNC_RULE_EXTENSIONS_BY_CODE)
      .filter(([, extensions]) => extensions.includes("js") && extensions.includes("mjs") && extensions.includes("cjs"))
      .map(([code]) => code)
      .sort();
    expect(onJavaScript).toEqual(["ASYNC_FLOATING_PROMISE", "ASYNC_MISSING_AWAIT", "ASYNC_THEN_WITHOUT_CATCH", "ASYNC_UNHANDLED_PROMISE"]);
  });
});
