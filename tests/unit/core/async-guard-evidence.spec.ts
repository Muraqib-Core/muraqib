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
