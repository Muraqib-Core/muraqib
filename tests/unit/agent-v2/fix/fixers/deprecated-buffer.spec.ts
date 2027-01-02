import { describe, expect, test } from "vitest";
import { DeprecatedBufferFixer } from "../../../../../src/agent-v2/fix/fixers/deprecated-buffer.js";
import type { PlanStep } from "../../../../../src/agent-v2/types.js";
import { put, tmp } from "../helpers.js";

const fixer = new DeprecatedBufferFixer();

function run(source: string, api: "new Buffer()" | "Buffer()" = "new Buffer()", file = "src/a.ts"): string {
  const root = tmp("buffer-fix-");
  put(root, file, source);
  const step = { issueId: "i", file, detail: `Deprecated API usage in ${file}: ${api} -> Use Buffer.from()` } as PlanStep;
  const [result] = fixer.propose([step], { projectRoot: root, choices: new Map() });
  if (result?.kind === "fix") return result.fix.edits[0]?.content ?? "";
  return result?.kind === "skip" ? `skip: ${result.reason}` : "decision";
}

describe("deprecated Buffer fixer", () => {
  test.each([
    ['new Buffer("a");', 'Buffer.from("a");'],
    ['new Buffer("aGk=", "base64");', 'Buffer.from("aGk=", "base64");'],
    ["new Buffer(`a`).toString();", "Buffer.from(`a`).toString();"],
    ["new Buffer(10);", "Buffer.alloc(10);"],
    ['new  Buffer("a"); const x = new Buffer(2);', 'Buffer.from("a"); const x = Buffer.alloc(2);'],
    ['import { Buffer } from "node:buffer";\r\nexport const a = new Buffer("a");\r\n', 'import { Buffer } from "node:buffer";\r\nexport const a = Buffer.from("a");\r\n'],
  ])("rewrites %j", (before, after) => {
    expect(run(before)).toBe(after);
  });

  test("rewrites the call form only for the call finding", () => {
    expect(run('Buffer("a"); new Buffer("b");', "Buffer()")).toBe('Buffer.from("a"); new Buffer("b");');
  });

  test.each(['"hello"', '"aGVsbG8=", "base64"', '"00ff", "hex"', '""', "0", "16", "0x10"])("builds the same bytes as the old constructor for (%s)", (args) => {
    const bytes = (code: string): unknown => new Function("Buffer", `return [...${code}]`)(Buffer);
    expect(bytes(run(`new Buffer(${args})`))).toEqual(bytes(`new Buffer(${args})`));
  });

  test("a .js file gets no TypeScript", () => {
    expect(run('module.exports = new Buffer("a");', "new Buffer()", "src/a.js")).toBe('module.exports = Buffer.from("a");');
  });

  test.each([
    "new Buffer(x);",
    'new Buffer("a" + b);',
    "new Buffer(`${x}`);",
    "new Buffer([1, 2]);",
    "new Buffer(1.5);",
    "new Buffer(-1);",
    "new Buffer();",
    "new Buffer(10, \"utf8\");",
    'new Buffer("a", enc);',
    'new Buffer("a"); new Buffer(x);',
    'import { Buffer } from "safe-buffer";\nnew Buffer("a");',
    'import Buffer from "./mine";\nnew Buffer("a");',
    'function f(Buffer) { return new Buffer("a"); }',
    'namespace Buffer {}\nnew Buffer("a");',
    'enum Buffer {}\nnew Buffer("a");',
    'const C = class Buffer { f() { return new Buffer("a"); } };',
    'const a = new /* why */ Buffer("a");',
    "new Buffer(...xs);",
  ])("leaves %j", (source) => {
    expect(run(source)).toMatch(/^skip: /);
  });
});
