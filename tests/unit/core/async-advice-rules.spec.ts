import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AsyncGuard, performAsyncAudit } from "../../../src/core/async-guard.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "async-rules-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function write(name: string, content: string): void {
  const full = path.join(dir, name);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

const GENERAL = "Use async/await and proper error handling";

async function recommendations(name: string, content: string): Promise<[string, string | undefined][]> {
  write(name, content);
  const result = await new AsyncGuard({ targetPath: dir }).execute();
  return result.issues.map((issue) => [issue.code, issue.recommendation]);
}

const effect = (body: string): string => `import { useEffect } from "react";\nexport function V() {\n  useEffect(() => { ${body} }, []);\n}\n`;

describe("no async rule advises async/await inside a non-async callback", () => {
  it.each([
    ["ASYNC_THEN_WITHOUT_CATCH", effect('fetch("/api/items").then((r) => r.json());')],
    ["ASYNC_THEN_WITHOUT_CATCH", 'export function V() {\n  useEffect(() => {\n    load()\n      .then(use);\n  }, []);\n}\n'],
    ["ASYNC_UNHANDLED_PROMISE", effect("new Promise((resolve, reject) => { run(resolve, reject); });").replace("useEffect(() => { ", "useEffect(() => {\n").replace(" }, []);", "\n  }, []);")],
    ["ASYNC_CALLBACK_HELL", "export function f(callback) {\n  db.find(q, function (a) { save(a, pick(map(a)), callback); });\n}\n"],
  ])("%s", async (code, source) => {
    const found = (await recommendations("src/App.tsx", source)).filter(([c]) => c === code);
    expect(found).toHaveLength(1);
    const advice = found[0]?.[1] ?? "";
    expect(advice).not.toBe(GENERAL);
    expect(advice).not.toMatch(/use async\/await/i);
    expect(advice).toContain("not make");
  });

  it("keeps the general advice for a chain in an async function", async () => {
    expect(await recommendations("src/a.ts", "export async function f(): Promise<void> {\n  load().then(use);\n}\n")).toEqual([["ASYNC_THEN_WITHOUT_CATCH", GENERAL]]);
  });
});

describe("a dropped fetch chain is reported once", () => {
  const run = (name: string, content: string): [string, string, number | undefined][] => {
    write(name, content);
    return performAsyncAudit(dir).findings.map((f) => [f.code, f.severity, f.line]);
  };

  it.each([
    ["on one line", '  fetch("/api/items").then((r) => r.json());', 2],
    ["across lines of arguments", '  fetch("/api/items", {\n    method: "POST",\n  }).then((r) => r.json());', 4],
    ["with finally after then", '  fetch("/api/items").then(use).finally(stop);', 2],
  ])("%s: only the chain finding, with the severity of the dropped call", (_name, body, line) => {
    expect(run("src/a.ts", `export function f(): void {\n${body}\n}\n`)).toEqual([["ASYNC_THEN_WITHOUT_CATCH", "error", line]]);
  });

  it("is a warning in .tsx, as both were", () => {
    expect(run("src/App.tsx", 'export function V() {\n  useEffect(() => {\n    fetch("/api/items").then((r) => r.json());\n  }, []);\n}\n')).toEqual([["ASYNC_THEN_WITHOUT_CATCH", "warning", 3]]);
  });

  it.each([
    ["after the chain", '  fetch("/a").then(use); fetch("/b");'],
    ["before the chain", '  fetch("/b"); fetch("/a").then(use);'],
  ])("keeps a different dropped call on the same line (%s)", (_name, body) => {
    expect(run("src/a.ts", `export function f(): void {\n${body}\n}\n`).map(([code]) => code).sort()).toEqual(["ASYNC_FLOATING_PROMISE", "ASYNC_THEN_WITHOUT_CATCH"]);
  });

  it("still reports the floating call when the chain rule stays quiet (a .catch( of another statement nearby)", () => {
    const found = run("src/a.ts", 'export function f(): void {\n  fetch("/a").then(use);\n  other().catch(log);\n}\n');
    expect(found).toEqual([["ASYNC_FLOATING_PROMISE", "error", 2]]);
  });
});
