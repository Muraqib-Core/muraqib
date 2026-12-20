import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { performAsyncAudit } from "../../../src/core/async-guard.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "async-local-"));
  fs.mkdirSync(path.join(dir, "src"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const codes = (file: string, source: string): string[] => {
  fs.writeFileSync(path.join(dir, "src", file), source);
  return performAsyncAudit(dir).findings.map((f) => f.code);
};

describe("ASYNC_FLOATING_PROMISE: a name the file declares itself is not the global fetch family", () => {
  it("is not reported for a synchronous local function named request", () => {
    const source = "export function run(setLog: (n: number) => void) {\n  function request(n: number) {\n    setLog(n);\n  }\n  request(1);\n}\n";
    expect(codes("a.ts", source)).not.toContain("ASYNC_FLOATING_PROMISE");
  });

  it("is not reported for a const arrow named query or a parameter named fetch", () => {
    expect(codes("b.ts", "const query = (x: number) => x;\nfunction f() {\n  query(1);\n}\n")).not.toContain("ASYNC_FLOATING_PROMISE");
    expect(codes("c.ts", "function g(fetch: (u: string) => void) {\n  fetch('a');\n}\n")).not.toContain("ASYNC_FLOATING_PROMISE");
  });

  it("is still reported for the global fetch, request and query, and for an async local one", () => {
    expect(codes("d.ts", "function f() {\n  fetch('/a');\n}\n")).toContain("ASYNC_FLOATING_PROMISE");
    expect(codes("e.ts", "function f() {\n  request('/a');\n}\n")).toContain("ASYNC_FLOATING_PROMISE");
    expect(codes("f.ts", "function f() {\n  query('select 1');\n}\n")).toContain("ASYNC_FLOATING_PROMISE");
    expect(codes("g.ts", "async function request(u: string) {\n  return u;\n}\nfunction f() {\n  request('/a');\n}\n")).toContain("ASYNC_FLOATING_PROMISE");
  });
});

describe("ASYNC_CALLBACK_HELL: an arrow with the callback among its own parameters forwards it", () => {
  it("is not reported for the one-line and the two-line forms", () => {
    const source = [
      "const resolveDestination = options.destination ??",
      "  ((_req, _file, callback) => callback(null, tmpdir()));",
      "const resolveFilename = options.filename ??",
      "  ((_req, _file, callback) =>",
      "    callback(null, randomBytes(16).toString('hex')));",
      "",
    ].join("\n");
    expect(codes("h.ts", source)).not.toContain("ASYNC_CALLBACK_HELL");
  });

  it("is still reported when the callback is called from a handler that does not take it as a parameter", () => {
    expect(codes("i.ts", "db.query(sql, (err, result) => { if (err) callback(err); else callback(null, result)))\n")).toContain("ASYNC_CALLBACK_HELL");
    expect(codes("j.ts", "run(callback, (a) => f(g(h(callback))));\n")).toContain("ASYNC_CALLBACK_HELL");
  });
});
