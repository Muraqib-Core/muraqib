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
