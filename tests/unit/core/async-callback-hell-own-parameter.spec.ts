import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { performAsyncAudit } from "../../../src/core/async-guard.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "callback-hell-"));
  fs.mkdirSync(path.join(dir, "src"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const hell = (source: string): boolean => {
  fs.writeFileSync(path.join(dir, "src", "a.ts"), source);
  return performAsyncAudit(dir).findings.some((f) => f.code === "ASYNC_CALLBACK_HELL");
};

describe("ASYNC_CALLBACK_HELL: a callback that is the inline arrow's own parameter is plumbing", () => {
  it.each([
    ["an arrow with a parenthesised parameter", "scheduler.set((cb) => setTimeout(cb, 0)).run(a(b(c)));"],
    ["an arrow with a bare parameter", "scheduler.set(cb => setTimeout(cb, 0)).run(a(b(c)));"],
    ["the long parameter name", "schedule((callback) => queue.push(callback)).run(a(b(c)));"],
  ])("is not reported: %s", (_name, source) => {
    expect(hell(source)).toBe(false);
  });

  it.each([
    ["a callback handed on", "run(callback, (a) => f(g(h(callback))));"],
    ["a callback called with a result", "db.query(sql, (err, result) => { if (err) callback(err); else callback(null, result)))"],
  ])("is still reported: %s", (_name, source) => {
    expect(hell(source)).toBe(true);
  });
});
