import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { performAsyncAudit } from "../../../src/core/async-guard.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "async-evidence-"));
  fs.mkdirSync(path.join(dir, "src"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const codes = (files: Record<string, string>): string[] => {
  for (const [file, source] of Object.entries(files)) fs.writeFileSync(path.join(dir, "src", file), source);
  return performAsyncAudit(dir).findings.map((finding) => finding.code).sort();
};
const one = (source: string): string[] => codes({ "a.ts": source });

describe("ASYNC_FLOATING_PROMISE: `request` and `query` need evidence that they return a promise", () => {
  it.each([
    ["the callback-style `request` package", "import request from 'request';\nexport function f(): void {\n  request('u', (e: Error) => { console.log(e); });\n}\n"],
    ["node:http", "import { request } from 'node:http';\nexport function f(): void {\n  request('http://x', () => {});\n}\n"],
    ["a router `query` from a package", "import { query } from '@solidjs/router';\nexport function f(): void {\n  query('a');\n}\n"],
    ["a request inside a promise executor", "export const run = (url: string, opts: object): Promise<void> =>\n  new Promise<void>((resolve, reject) => {\n    request(url, opts, (error: Error) => {\n      if (error) reject(error);\n      else resolve();\n    });\n  });\n"],
    ["a name nothing declares", "export function f(): void {\n  request('/a');\n  query('select 1');\n}\n"],
    ["a supertest-style chain that is awaited elsewhere", "import request from 'supertest';\nexport async function t(app: object): Promise<void> {\n  await request(app).get('/a');\n  request(app).get('/b').end(() => {});\n  request(app);\n}\n"],
  ])("is silent for %s", (_name, source) => {
    expect(one(source)).not.toContain("ASYNC_FLOATING_PROMISE");
  });

  it("is silent for synchronous functions of a relative import", () => {
    const lib = "export function query(a: string): string {\n  return a;\n}\nexport function request(a: string): string {\n  return a;\n}\n";
    expect(codes({ "lib.ts": lib, "a.ts": "import { query, request } from './lib';\nexport function f(): void {\n  query('a');\n  request('b');\n}\n" })).toEqual([]);
  });

  it("reports an async function of a relative import", () => {
    const lib = "export async function query(a: string): Promise<string> {\n  return a;\n}\n";
    expect(codes({ "lib.ts": lib, "a.ts": "import { query } from './lib';\nexport function f(): void {\n  query('a');\n}\n" })).toContain("ASYNC_FLOATING_PROMISE");
  });

  it("reports a local async const", () => {
    expect(one("const query = async (a: string) => a;\nfunction f() {\n  query('a');\n}\n")).toContain("ASYNC_FLOATING_PROMISE");
  });

  it.each(["await query('x');", "query('x').then(use).catch(log);"])("reports a bare call when the file also writes %s", (usage) => {
    expect(one(`import { query } from 'db';\nasync function g() {\n  ${usage}\n}\nfunction f() {\n  query('a');\n}\n`)).toContain("ASYNC_FLOATING_PROMISE");
  });

  it.each(["fetch('/a');", "axios('/a');", "axios.get('/a');", "new Promise((resolve, reject) => reject(1));", "load().then(use);"])("still reports %s", (statement) => {
    expect(one(`function f() {\n  ${statement}\n}\n`)).toHaveLength(1);
  });
});

describe("a statement that shares its line with other code", () => {
  const save = "export async function save(): Promise<void> {}\n";

  it("reports both calls of a one-line body", () => {
    expect(one(`${save}export function bad(): void { save(); fetch('https://x.y'); }\n`)).toEqual(["ASYNC_FLOATING_PROMISE", "ASYNC_MISSING_AWAIT"]);
  });

  it.each([
    "export function bad(): void { save() }",
    "export const bad = () => { log(); save(); };",
    "export function bad(a: boolean): void { if (a) { log(); } save(); }",
    "export function bad(): void {\n  log(); save();\n}",
    "export function bad(): void {\n  save(); log();\n}",
  ])("reports the dropped call in %s", (source) => {
    expect(one(`${save}${source}\n`)).toEqual(["ASYNC_MISSING_AWAIT"]);
  });

  it.each([
    "export async function ok(): Promise<void> { await save(); return save(); }",
    "export const ok = () => save();",
    "export function ok(): void { void save(); save().catch(log); const p = save(); }",
    "export function ok(): void { for (i = 0; save(); i++) {} }",
    "export function ok(): void { run(a, save()); }",
    "interface Store { save(): Promise<void>; fetch(): Promise<void>; }",
    "type Store = { id: number; fetch(a: string): Promise<void> };",
    "class Store { fetch(a: string) { return a; } }",
    "const o = { id: 1, fetch() { return 1; } };",
  ])("is silent for %s", (source) => {
    expect(one(`${save}${source}\n`)).toEqual([]);
  });

  it("is silent for calls in JSX containers", () => {
    const source = "async function load() {}\nexport const C = () => (\n  <div>\n    {a}{load()}\n    <p onClick={load}>{fetch('/a')}</p>\n  </div>\n);\n";
    expect(codes({ "a.tsx": source })).toEqual([]);
  });
});

describe("ASYNC_CALLBACK_HELL needs a continuation on the line", () => {
  it.each([
    "return createInnerProxy(callback, [...path, key], memo[key] ?? (memo[key] = emptyObject()));",
    "return defer(() => transform(callback(data, ack))).pipe(",
  ])("is silent for %s", (source) => {
    expect(one(`${source}\n`)).not.toContain("ASYNC_CALLBACK_HELL");
  });

  it.each([
    "run(callback, (a) => f(g(h(callback))));",
    "run(callback, function (a) { f(g(a)); });",
    "run(callback, () => { f(g(h(callback))); });",
  ])("is still reported for %s", (source) => {
    expect(one(`${source}\n`)).toContain("ASYNC_CALLBACK_HELL");
  });
});
