import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { performAsyncAudit } from "../../../src/core/async-guard.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "callback-forwarding-"));
  fs.mkdirSync(path.join(dir, "src"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** The lines of `src/a.ts` that get an `ASYNC_CALLBACK_HELL` message. */
const hellLines = (source: string): number[] => {
  fs.writeFileSync(path.join(dir, "src", "a.ts"), source);
  return performAsyncAudit(dir)
    .findings.filter((f) => f.code === "ASYNC_CALLBACK_HELL")
    .map((f) => Number(/:(\d+) /.exec(f.message)?.[1]));
};

describe("ASYNC_CALLBACK_HELL: an arrow that only forwards to the callback is no nesting", () => {
  it.each([
    ["an event listener re-registered with a spread", "this.subClient.on(event, (...args: [any]) => callback('sub', ...args));"],
    ["an event listener inside an argument list", "client.on(event, (...args: [any]) => callback(type, ...args)),"],
    ["a one-shot listener with a typed parameter", "client.once(DISCONNECT_EVENT, (reason: string) => callback(reason));"],
    ["the second listener of the pair", "this.pubClient.on(event, (...args: [any]) => callback('pub', ...args));"],
    ["a promise bridged to a node-style callback", "render().then(html => callback(null, html), callback);"],
    ["an observer that hands an error to the callback", "error: (err: any) => callback(toSendableError(err)),"],
    ["the short name cb", "emitter.on(name, (...args: any[]) => cb(name, ...args));"],
  ])("is not reported: %s", (_name, source) => {
    expect(hellLines(`${source}\n`)).toEqual([]);
  });

  it.each([
    ["a callback handed on next to a forwarding arrow", "run(callback, (a) => callback(a));"],
    ["a promise bridge whose chain also receives the callback", "load(callback).then(x => callback(null, x), callback);"],
    ["a callback called with a result in a block body", "db.query(sql, (err, result) => { if (err) callback(err); else callback(null, result)))"],
  ])("is still reported: %s", (_name, source) => {
    expect(hellLines(`${source}\n`)).toEqual([1]);
  });

  it("still reports a pyramid inside a forwarding wrapper, and only that line", () => {
    const source = [
      "client.on(event, (...args) => callback(type, ...args));",
      "client.on(event, (...args) => {",
      "  db.query(sql, (err, result) => { if (err) callback(err); else callback(null, result)))",
      "});",
      "",
    ].join("\n");
    expect(hellLines(source)).toEqual([3]);
  });
});
