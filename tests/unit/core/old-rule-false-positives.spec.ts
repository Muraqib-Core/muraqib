import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { performAsyncAudit } from "../../../src/core/async-guard.js";
import { DeadCodeGuard } from "../../../src/rules/dead-code-guard.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "old-rule-fp-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function write(files: Record<string, string>): void {
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
}
const asyncCodes = (source: string): string[] => {
  write({ "src/a.ts": source });
  return performAsyncAudit(dir).findings.map((f) => f.code);
};
const deadIssues = async (files: Record<string, string>): Promise<string[]> => {
  write(files);
  return (await new DeadCodeGuard(dir).execute()).issues.map((i) => `${i.code}:${i.message}`);
};

describe("ASYNC_UNHANDLED_PROMISE only for a promise nobody receives", () => {
  it.each([
    ["a bare statement", "function f(): void {\n  new Promise((resolve, reject) => {\n    run(resolve, reject);\n  });\n}"],
    ["a bare statement at top level", "new Promise((resolve, reject) => run(resolve, reject));"],
  ])("is reported: %s", (_name, source) => {
    expect(asyncCodes(source)).toContain("ASYNC_UNHANDLED_PROMISE");
  });

  it.each([
    ["awaited", "async function f(): Promise<void> {\n  await new Promise((resolve, reject) => (handlers[id] = { resolve, reject }));\n}"],
    ["awaited over two lines", "async function f(): Promise<void> {\n  await new Promise((resolve, reject) => {\n    run(resolve, reject);\n  });\n}"],
    ["returned", "function f(): Promise<void> {\n  return new Promise((resolve, reject) => run(resolve, reject));\n}"],
    ["assigned", "const p = new Promise((resolve, reject) => run(resolve, reject));"],
    ["assigned to a property", "obj.ready = new Promise((resolve, reject) => run(resolve, reject));"],
    ["the body of an arrow function", "const make = (): Promise<void> => new Promise((resolve, reject) => run(resolve, reject));"],
    ["passed to a call", "use(new Promise((resolve, reject) => run(resolve, reject)));"],
    ["inside Promise.all", "async function f(): Promise<void> {\n  await Promise.all([new Promise((resolve, reject) => run(resolve, reject))]);\n}"],
    ["inside an array", "const list = [\n  new Promise((resolve, reject) => run(resolve, reject)),\n];"],
    ["a property value", "const o = {\n  ready: new Promise((resolve, reject) => run(resolve, reject)),\n};"],
    ["with a .catch on the next lines", "new Promise((resolve, reject) => {\n  run(resolve, reject);\n}).catch(report);"],
    ["an executor that can only fulfil", "new Promise((resolve) => setTimeout(resolve, 10));"],
  ])("is not reported: %s", (_name, source) => {
    expect(asyncCodes(source)).not.toContain("ASYNC_UNHANDLED_PROMISE");
  });
});

describe("ASYNC_CALLBACK_HELL needs a callback handed on as an argument", () => {
  it.each([
    ["a callback and a deep chain", "run(callback, (a) => f(g(h(callback))));"],
    ["a cb argument", "run(a, (err) => f(g(h(cb))));"],
    ["an error-first callback", "someFunc(callback, (err, result) => { handle(callback) })"],
    ["a callback called with arguments", "db.query(sql, (err, result) => { if (err) callback(err); else callback(null, result)))"],
  ])("is reported: %s", (_name, source) => {
    expect(asyncCodes(`${source}\n`)).toContain("ASYNC_CALLBACK_HELL");
  });

  it.each([
    ["a property of callback", "expect(callback.mock.calls.map(([{ phase }]) => phase)).toEqual([\n  1,\n]);"],
    ["a bare call of cb", "const later = (): void => setTimeout(() => cb(), 1);"],
    ["a call of callback inside a chain", "ready.then(() => callback()).finally(() => done());"],
    ["no callback at all", "run(a, (b) => f(g(h(b))));"],
    ["a longer name", "run(onCallbackDone, (b) => f(g(h(b))));"],
  ])("is not reported: %s", (_name, source) => {
    expect(asyncCodes(`${source}\n`)).not.toContain("ASYNC_CALLBACK_HELL");
  });
});

describe("UNREACHABLE_CODE does not take a // inside a string for a comment", () => {
  // The shape that np has: a callback that returns a template with https:// as its last statement.
  const url = [
    "export const linkify = (url: string, message: string): string => {",
    "  if (!url) {",
    "    return message;",
    "  }",
    "",
    "  return message.replace(issueRegex(), (issue: string) => {",
    "    const part = issue.replace('#', '/issues/');",
    "",
    "    if (issue.startsWith('#')) {",
    "      return link(issue, `${url}${part}`);",
    "    }",
    "",
    "    return link(issue, `https://github.com/${part}`);",
    "  });",
    "};",
    "",
    "export const next = (a: number): number => a + 1;",
    "",
  ].join("\n");

  it("a template with https:// after a return is not a comment", async () => {
    expect(await deadIssues({ "src/a.ts": url })).not.toEqual(expect.arrayContaining([expect.stringContaining("UNREACHABLE_CODE:")]));
  });

  it.each([
    ["double quotes", 'return fetchIt("http://x.io/a");'],
    ["single quotes", "return fetchIt('http://x.io/a');"],
    ["a url followed by a real comment", "return fetchIt('http://x.io/a'); // done"],
  ])("a string with // (%s) is not a comment", async (_name, statement) => {
    const source = `export function f(): void {\n  ${statement}\n}\n\nexport const g = 1;\n`;
    expect(await deadIssues({ "src/a.ts": source })).not.toEqual(expect.arrayContaining([expect.stringContaining("UNREACHABLE_CODE:")]));
  });

  it("code after a return is still reported", async () => {
    const source = "export function f(): number {\n  return 1;\n  console.log('x');\n}\n";
    expect(await deadIssues({ "src/a.ts": source })).toEqual(expect.arrayContaining([expect.stringContaining("UNREACHABLE_CODE:")]));
  });
});

describe("UNUSED_EXPORT reads every source extension for consumers", () => {
  const lib = "export const helper = (): number => 1;\n";

  it("an export that nobody uses is reported", async () => {
    expect(await deadIssues({ "src/lib.ts": lib, "src/other.ts": "export const z = 2;\nz;\n" })).toEqual(expect.arrayContaining([expect.stringContaining("UNUSED_EXPORT:")]));
  });

  it.each(["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"])("a consumer in a .%s file keeps the export alive", async (ext) => {
    const issues = await deadIssues({ "src/lib.ts": lib, [`src/user.${ext}`]: "import { helper } from './lib';\nhelper();\n" });
    expect(issues).not.toEqual(expect.arrayContaining([expect.stringContaining("UNUSED_EXPORT:")]));
  });
});
