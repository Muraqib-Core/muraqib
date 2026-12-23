import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AsyncGuard } from "../../../src/core/async-guard.js";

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
