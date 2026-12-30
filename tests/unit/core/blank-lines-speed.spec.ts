import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { performAsyncAudit } from "../../../src/core/async-guard.js";
import { findSecurityPatterns } from "../../../src/core/security-patterns/find-patterns.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "blank-lines-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const asyncCodes = (source: string): string[] => {
  fs.writeFileSync(path.join(dir, "a.ts"), source);
  return performAsyncAudit(dir).findings.map((finding) => finding.code);
};
const elapsed = (run: () => void): number => {
  const started = performance.now();
  run();
  return performance.now() - started;
};

// The audited project is hostile: each of these took 10 seconds or more, and a longer file grew with the square of its size.
describe("a file made to stall the audit", () => {
  test.each([
    ["a word before blank lines", `run\n${"\n".repeat(150_000)}`],
    ["a word before CRLF blank lines", `run\r\n${"\r\n".repeat(75_000)}`],
    ["a word before a long comment", `run\n/*${"\n".repeat(150_000)}*/`],
  ])("async-guard: %s", (_name, source) => {
    expect(elapsed(() => asyncCodes(source))).toBeLessThan(5000);
  });

  test("security-patterns-guard: blank lines", () => {
    const source = `fetch(a);\nconst password = b;\n${"\n".repeat(100_000)}`;
    expect(elapsed(() => findSecurityPatterns(source, "src/a.ts"))).toBeLessThan(5000);
  });
});

describe("what the same patterns must still read", () => {
  test.each([
    ["a method with a modifier and a type parameter", "class A {\n\n\n  public static async load <T>(a: T): Promise<T> { return a; }\n  async run(): Promise<void> {\n    this.load(1);\n  }\n}\n"],
    ["a typed async property", "class A {\n  private readonly load: Loader = async () => {};\n  async run(): Promise<void> {\n    this.load();\n  }\n}\n"],
  ])("%s is async", (_name, source) => {
    expect(asyncCodes(source)).toEqual(["ASYNC_MISSING_AWAIT"]);
  });

  test("a synchronous method with type parameters of the same name keeps the call silent", () => {
    const sync = "class B {\n  protected load <T> (a: T): T {\n    return a;\n  }\n}\n";
    expect(asyncCodes(`class A {\n  async load(): Promise<void> {}\n  async run(): Promise<void> {\n    this.load();\n  }\n}\n${sync}`)).toEqual([]);
  });

  test("a client file is recognised after blank lines and an indent", () => {
    const call = "export async function f(req) { await fetch(req.query.url); }\n";
    expect(findSecurityPatterns(`\n\n  "use client";\n${call}`, "src/a.ts")).toEqual([]);
    expect(findSecurityPatterns(`\n\n${call}`, "src/a.ts").map((finding) => finding.code)).toEqual(["SEC_SSRF"]);
  });
});
