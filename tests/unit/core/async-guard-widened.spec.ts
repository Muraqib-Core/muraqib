import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { performAsyncAudit } from "../../../src/core/async-guard.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "async-widened-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Writes the files, audits the folder and returns `file:line:CODE` for every finding. */
function run(files: Record<string, string>): string[] {
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return performAsyncAudit(dir).findings.map((f) => `${f.file}:${f.line}:${f.code}`).sort();
}
const one = (source: string, file = "src/a.ts"): string[] => run({ [file]: source });
const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

describe("ASYNC_THEN_WITHOUT_CATCH is only for a chain nobody receives", () => {
  it.each([
    ["a bare statement", "load().then(use);"],
    ["a statement in a function", "function f() {\n  load().then(use);\n}"],
    ["a multi-line chain", "load()\n  .then(a)\n  .then(b);"],
    ["inside a callback body", "items.forEach((i) => {\n  load(i).then(use);\n});"],
    ["a statement after a block (no semicolons)", "if (a) {\n  b();\n}\nload().then(use)"],
    ["a statement after a line without semicolon", "const a = 1\nload().then(use)"],
  ])("is reported: %s", (_name, source) => {
    expect(one(source).filter((f) => f.endsWith("ASYNC_THEN_WITHOUT_CATCH")).length).toBeGreaterThan(0);
  });

  it.each([
    ["returned", "function f() {\n  return load().then(use);\n}"],
    ["returned over several lines", "function f() {\n  return load()\n    .then(a)\n    .then(b);\n}"],
    ["awaited", "async function f() {\n  await load().then(use);\n}"],
    ["assigned with const", "const p = load().then(use);"],
    ["assigned to a variable", "let p;\np = load().then(use);"],
    ["assigned to a property", "this.ready = load().then(use);"],
    ["exported", "export default load().then(use);"],
    ["the body of an arrow function", "const f = () => load().then(use);"],
    ["passed as an argument", "register(load().then(use));"],
    ["inside Promise.all", "await Promise.all([load().then(a), load().then(b)]);"],
    ["inside an array literal", "const list = [load().then(a)];"],
    ["an object property value", "const o = {\n  ready: load().then(use),\n};"],
    ["a spread argument", "foo(...[load().then(use)]);"],
    ["thrown or voided", "void load().then(use);"],
    ["handled with a rejection argument", "load().then(use, report);"],
    ["handled with a catch", "load().then(use).catch(report);"],
    ["handled with a catch on a later line", "load()\n  .then(use)\n  .catch(report);"],
    ["handled through finally and catch", "load()\n  .then(a)\n  .finally(b)\n  .catch(c);"],
  ])("is not reported: %s", (_name, source) => {
    expect(one(source).filter((f) => f.endsWith("ASYNC_THEN_WITHOUT_CATCH"))).toEqual([]);
  });

  it("keeps the line numbers of what it still reports", () => {
    expect(one(lines("const a = 1;", "load().then(use);"))).toEqual(["src/a.ts:2:ASYNC_THEN_WITHOUT_CATCH"]);
  });
});

describe("Promise.all / allSettled / race / any as a statement", () => {
  const MISSING = "ASYNC_MISSING_AWAIT";

  it.each(["all", "allSettled", "race", "any"])("reports Promise.%s dropped as a statement", (method) => {
    expect(one(`async function f() {\n  Promise.${method}([a(), b()]);\n}`)).toEqual([`src/a.ts:2:${MISSING}`]);
  });

  it.each([
    ["a multi-line array", "function f() {\n  Promise.all([\n    a(),\n    b(),\n  ]);\n}", "src/a.ts:2"],
    ["a call without a semicolon", "function f() {\n  Promise.all([a(), b()])\n  next()\n}", "src/a.ts:2"],
    ["a map over items", "function f(items: string[]) {\n  Promise.all(items.map((i) => work(i)));\n}", "src/a.ts:2"],
    ["a line indented with tabs", "function f() {\n\tPromise.allSettled(list);\n}", "src/a.ts:2"],
    ["a space before the dot", "Promise .all([a()]);", "src/a.ts:1"],
  ])("reports %s", (_name, source, where) => {
    expect(one(source)).toEqual([`${where}:${MISSING}`]);
  });

  it.each([
    ["awaited", "async function f() {\n  await Promise.all([a(), b()]);\n}"],
    ["returned", "function f() {\n  return Promise.all([a(), b()]);\n}"],
    ["assigned", "const all = Promise.all([a(), b()]);"],
    ["assigned later", "let all;\nall = Promise.all([a()]);"],
    ["voided on purpose", "void Promise.all([a(), b()]);"],
    ["passed as an argument", "register(Promise.all([a()]));"],
    ["the body of an arrow function", "const run = () => Promise.all([a()]);"],
    ["the arrow body on the next line", "const run = () =>\n  Promise.all([a()]);"],
    ["handled with .catch", "Promise.all([a()]).catch(report);"],
    ["handled with .then and a rejection handler", "Promise.all([a()]).then(use, report);"],
    ["handled with .catch on the next line", "Promise.all([\n  a(),\n])\n  .catch(report);"],
    ["inside a conditional expression", "const x = ok ? Promise.all([a()]) : Promise.resolve([]);"],
    ["in an array of promises", "await Promise.all([Promise.all([a()]), b()]);"],
    ["in a comment", "// Promise.all([a()]);\n/* Promise.race([a()]); */"],
    ["in a string or a template", "const s = 'Promise.all([a()]);';\nconst t = `Promise.all([a()]);`;"],
    ["another object's all()", "list.all([a()]);\nPromiseLike.all([a()]);"],
    ["a user function named like it", "all([a()]);\nrace([a()]);"],
    ["Promise.resolve and Promise.reject", "Promise.resolve(1);\nPromise.reject(new Error('x'));"],
  ])("does not report %s", (_name, source) => {
    expect(one(source).filter((f) => f.endsWith(MISSING))).toEqual([]);
  });

  it("is a warning, so existing severities are untouched", () => {
    run({ "src/a.ts": "Promise.all([a()]);\n" });
    const finding = performAsyncAudit(dir).findings.find((f) => f.code === MISSING);
    expect(finding?.severity).toBe("warning");
    expect(finding?.message).toContain("Promise.all()");
  });
});
