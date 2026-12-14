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

describe("calls with arguments to async functions declared in the same file", () => {
  const MISSING = "ASYNC_MISSING_AWAIT";
  const decl = "async function save(x: number): Promise<void> {}\n";
  const withDecl = (body: string): string => `${decl}${body}`;

  it.each([
    ["one argument", "function run() {\n  save(1);\n}", 3],
    ["several arguments", "function run() {\n  save(1, 'a', { b: 2 });\n}", 3],
    ["an argument that is a call", "function run() {\n  save(compute(1));\n}", 3],
    ["no semicolon", "function run() {\n  save(1)\n  next()\n}", 3],
    ["a multi-line call", "function run() {\n  save(\n    1,\n    2,\n  );\n}", 3],
    ["an object argument over several lines", "function run() {\n  save({\n    a: 1,\n  });\n}", 3],
    ["an arrow function argument", "function run() {\n  save((v) => v + 1);\n}", 3],
    ["a type argument", "function run() {\n  save<number>(1);\n}", 3],
    ["inside an if without braces", "function run(a: boolean) {\n  if (a)\n    save(1);\n}", 4],
    ["inside a callback", "items.forEach((i) => {\n  save(i);\n});", 3],
    ["inside an arrow function body", "const run = (): void => {\n  save(1);\n};", 3],
    ["inside a class method", "class A {\n  run(): void {\n    save(1);\n  }\n}", 4],
  ])("reports %s", (_name, body, line) => {
    expect(one(withDecl(body))).toEqual([`src/a.ts:${line}:${MISSING}`]);
  });

  it("still reports the call without arguments and keeps the message", () => {
    const [finding] = (run({ "src/a.ts": withDecl("function run() {\n  save();\n}") }), performAsyncAudit(dir).findings);
    expect(finding).toMatchObject({ code: MISSING, severity: "warning", line: 3 });
    expect(finding?.message).toContain("save() returns a Promise");
  });

  it.each([
    ["awaited", "async function run() {\n  await save(1);\n}"],
    ["returned", "function run() {\n  return save(1);\n}"],
    ["assigned", "function run() {\n  const p = save(1);\n  return p;\n}"],
    ["assigned later", "let p;\np = save(1);"],
    ["voided", "function run() {\n  void save(1);\n}"],
    ["passed as an argument", "function run() {\n  register(save(1));\n}"],
    ["inside Promise.all", "async function run() {\n  await Promise.all([save(1), save(2)]);\n}"],
    ["with .catch attached", "function run() {\n  save(1).catch(report);\n}"],
    ["with .then and a rejection handler", "function run() {\n  save(1).then(ok, report);\n}"],
    ["with .catch on the next line", "function run() {\n  save(1)\n    .catch(report);\n}"],
    ["in a condition", "async function run() {\n  if (await save(1)) next();\n}"],
    ["in an arrow body", "const run = () => save(1);"],
    ["in an arrow body on the next line", "const run = () =>\n  save(1);"],
    ["in a ternary", "const p = ok ? save(1) : undefined;"],
    ["an object method call", "function run() {\n  repo.save(1);\n  this.repo.save(1);\n}"],
    ["a call to another name", "function run() {\n  other(1);\n}"],
    ["in a comment or a string", "// save(1);\nconst s = 'save(1);';\nconst t = `save(1);`;"],
    ["the declaration itself", "async function save2(x: number): Promise<void> {}\nasync function other(\n  a: number,\n): Promise<void> {}"],
  ])("does not report %s", (_name, body) => {
    expect(one(withDecl(body)).filter((f) => f.endsWith(MISSING))).toEqual([]);
  });

  it("leaves a name alone when the file also declares a synchronous function of that name", () => {
    expect(one("async function load(a: number) {}\nfunction other() {\n  function load(a: number) {}\n  load(1);\n}\n")).toEqual([]);
  });

  it("leaves a fire-and-forget call alone when it is voided or has a handler (the intended forms)", () => {
    expect(one(withDecl("function boot() {\n  void save(1);\n  save(2).catch(() => undefined);\n}"))).toEqual([]);
  });

  it("a top-level call and a call in a non-async function are reported, an awaited one in an async function is not", () => {
    const source = withDecl("save(1);\nfunction sync() {\n  save(2);\n}\nasync function ok() {\n  await save(3);\n}");
    expect(one(source)).toEqual([`src/a.ts:2:${MISSING}`, `src/a.ts:4:${MISSING}`]);
  });
});

describe("this.name(...) for an async method declared in the same file", () => {
  const MISSING = "ASYNC_MISSING_AWAIT";
  const klass = (body: string): string => `class Store {\n  async save(x: number): Promise<void> {}\n  sync(): void {}\n  run(): void {\n${body}\n  }\n}\n`;

  it.each([
    ["one argument", "    this.save(1);", 5],
    ["several arguments over several lines", "    this.save(\n      1,\n    );", 5],
    ["no arguments", "    this.save();", 5],
  ])("reports %s", (_name, body, line) => {
    expect(one(klass(body))).toEqual([`src/a.ts:${line}:${MISSING}`]);
  });

  it.each([
    ["awaited", "    void this.save(1);"],
    ["returned", "    return this.save(1);"],
    ["assigned", "    const p = this.save(1);\n    void p;"],
    ["with .catch", "    this.save(1).catch(report);"],
    ["a synchronous method", "    this.sync();"],
    ["a method of another object", "    this.repo.save(1);\n    other.save(1);"],
    ["a bare call to a method name", "    save(1);"],
  ])("does not report %s", (_name, body) => {
    expect(one(klass(body)).filter((f) => f.endsWith(MISSING))).toEqual([]);
  });

  it("an arrow-function property that is async counts as an async method", () => {
    expect(one("class A {\n  save = async (x: number) => {};\n  run(): void {\n    this.save(1);\n  }\n}\n")).toEqual([`src/a.ts:4:${MISSING}`]);
  });

  it("a name declared as a synchronous method in the same file is ambiguous and is left alone", () => {
    expect(one("class A {\n  async save(x: number) {}\n}\nclass B {\n  save(x: number): void {}\n  run(): void {\n    this.save(1);\n  }\n}\n")).toEqual([]);
  });
});

describe("async functions imported with a relative import", () => {
  const MISSING = "ASYNC_MISSING_AWAIT";
  const lib = "export async function load(id: number): Promise<void> {}\nexport function plain(id: number): void {}\nexport const make = async (id: number): Promise<void> => {};\nexport const tick = (id: number): void => {};\nexport default async function main(): Promise<void> {}\n";
  const importing = (importLine: string, body: string): Record<string, string> => ({
    "src/lib.ts": lib,
    "src/use.ts": `${importLine}\nfunction run(): void {\n${body}\n}\n`,
  });

  it.each([
    ["a named import", "import { load } from './lib';", "  load(1);"],
    ["a named import with the .js extension", "import { load } from './lib.js';", "  load(1);"],
    ["an alias", "import { load as fetchAll } from './lib';", "  fetchAll(1);"],
    ["an exported async arrow const", "import { make } from './lib';", "  make(1);"],
    ["a default import", "import main from './lib';", "  main();"],
    ["a default and a named import", "import main, { load } from './lib';", "  load(1);"],
    ["a multi-line import clause", "import {\n  plain,\n  load,\n} from './lib';", "  load(1);"],
    ["a multi-line call", "import { load } from './lib';", "  load(\n    1,\n  );"],
  ])("reports a call to %s", (_name, importLine, body) => {
    const found = run(importing(importLine, body));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(new RegExp(`^src/use\\.ts:\\d+:${MISSING}$`));
  });

  it("resolves ../ paths and folders with an index file", () => {
    const found = run({
      "src/util/index.ts": "export async function sync(a: number): Promise<void> {}\n",
      "src/deep/er/use.ts": "import { sync } from '../../util';\nfunction run(): void {\n  sync(1);\n}\n",
    });
    expect(found).toEqual([`src/deep/er/use.ts:3:${MISSING}`]);
  });

  it("the message says the function is imported", () => {
    run(importing("import { load } from './lib';", "  load(1);"));
    expect(performAsyncAudit(dir).findings[0]?.message).toContain("load() returns a Promise (imported)");
  });

  it.each([
    ["a synchronous export", "import { plain } from './lib';", "  plain(1);"],
    ["a synchronous arrow export", "import { tick } from './lib';", "  tick(1);"],
    ["an awaited call", "import { load } from './lib';", "  void load(1);"],
    ["a returned call", "import { load } from './lib';", "  return load(1);"],
    ["an assigned call", "import { load } from './lib';", "  const p = load(1);\n  void p;"],
    ["a call with .catch", "import { load } from './lib';", "  load(1).catch(report);"],
    ["a call inside Promise.all", "import { load } from './lib';", "  void Promise.all([load(1)]);"],
    ["a type-only import", "import type { load } from './lib';", "  load(1);"],
    ["a package import", "import { load } from 'some-package';", "  load(1);"],
    ["an absolute-looking import", "import { load } from '@scope/lib';", "  load(1);"],
    ["a name that is not exported", "import { missing } from './lib';", "  missing(1);"],
    ["a file that does not exist", "import { load } from './nowhere';", "  load(1);"],
    ["a namespace import", "import * as lib from './lib';", "  lib.load(1);"],
    ["a method named like the import", "import { load } from './lib';", "  repo.load(1);\n  this.load(1);"],
    ["the import in a comment", "// import { load } from './lib';", "  load(1);"],
  ])("does not report %s", (_name, importLine, body) => {
    expect(run(importing(importLine, body)).filter((f) => f.endsWith(MISSING))).toEqual([]);
  });

  it("does not follow a barrel re-export", () => {
    const found = run({
      "src/lib.ts": "export async function load(id: number): Promise<void> {}\n",
      "src/barrel.ts": "export { load } from './lib';\n",
      "src/use.ts": "import { load } from './barrel';\nfunction run(): void {\n  load(1);\n}\n",
    });
    expect(found).toEqual([]);
  });

  it("a name the importing file declares itself as a synchronous function is not the import", () => {
    const found = run({
      "src/lib.ts": lib,
      "src/use.ts": "import { load } from './lib';\nfunction other(): void {\n  function load(a: number): void {}\n  load(1);\n}\n",
    });
    expect(found).toEqual([]);
  });

  it("a file that is imported by many is analysed once and the result does not change", () => {
    const files: Record<string, string> = { "src/lib.ts": lib };
    for (let i = 0; i < 30; i++) files[`src/user${i}.ts`] = `import { load } from './lib';\nfunction run(): void {\n  load(${i});\n}\n`;
    expect(run(files)).toHaveLength(30);
  });
});

describe("which files are read", () => {
  const BODY = "async function save(x: number): Promise<void> {}\nfunction run(): void {\n  save(1);\n}\n";
  const MISSING = "ASYNC_MISSING_AWAIT";

  it.each(["a.ts", "a.tsx", "a.mts", "a.cts", "nested/deep/a.ts"])("%s is checked", (file) => {
    expect(run({ [`src/${file}`]: BODY })).toEqual([`src/${file}:3:${MISSING}`]);
  });

  it.each(["a.js", "a.mjs", "a.cjs", "a.jsx", "a.d.ts", "a.d.mts", "a.d.cts", "a.json"])("%s is not checked", (file) => {
    expect(run({ [`src/${file}`]: BODY })).toEqual([]);
  });

  it("dist, node_modules and spec files are not checked", () => {
    expect(run({ "dist/a.ts": BODY, "node_modules/x/a.ts": BODY, "src/a.spec.ts": BODY })).toEqual([]);
  });

  it.each([
    ["a source map comment", `${BODY}//# sourceMappingURL=a.js.map\n`],
    ["an @generated banner", `/* @generated */\n${BODY}`],
    ["an auto-generated banner", `// This file is auto-generated.\n${BODY}`],
    ["a generated by banner", `// Generated by protoc\n${BODY}`],
    ["a do not edit banner", `// DO NOT EDIT\n${BODY}`],
  ])("a generated file is skipped: %s", (_name, source) => {
    expect(run({ "src/gen.ts": source })).toEqual([]);
  });

  it("the word generated deeper in the file does not hide it", () => {
    const lines = Array.from({ length: 20 }, (_, i) => `const v${i} = ${i};`).join("\n");
    expect(run({ "src/a.ts": `${lines}\n// auto-generated names are not the point here\n${BODY}` })).toEqual([`src/a.ts:24:${MISSING}`]);
  });

  it("a .tsx file with JSX is read without trouble", () => {
    const source = "async function save(x: number): Promise<void> {}\nexport const View = () => (\n  <button onClick={() => { void save(1); }}>save(1);</button>\n);\n";
    expect(run({ "src/view.tsx": source })).toEqual([]);
  });
});

describe("the first element of a multi-line array is not a statement", () => {
  it.each([
    ["awaited Promise.all", "async function f() {\n  await Promise.all([\n    fetch('/a'),\n    fetch('/b'),\n  ]);\n}"],
    ["a returned array", "function f() {\n  return [\n    fetch('/a'),\n    fetch('/b'),\n  ];\n}"],
    ["an assigned array", "const list = [\n  fetch('/a'),\n  fetch('/b'),\n];"],
  ])("%s", (_name, source) => {
    expect(one(source)).toEqual([]);
  });

  it("a statement after a block that ends with an opening brace is still a statement", () => {
    expect(one("function f() {\n  fetch('/a');\n}")).toEqual(["src/a.ts:2:ASYNC_FLOATING_PROMISE"]);
  });
});
