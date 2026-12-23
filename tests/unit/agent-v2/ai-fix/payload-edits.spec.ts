import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { parseEdits } from "../../../../src/agent-v2/ai-fix/edits.js";
import { buildPayload } from "../../../../src/agent-v2/ai-fix/payload.js";
import { errorKey, parseTscErrors } from "../../../../src/agent-v2/ai-fix/tsc-errors.js";
import { put, tmp } from "../fix/helpers.js";
import { MATH_FIXED_LINE, MATH_SRC } from "./project.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

function dir(files: Record<string, string>): string {
  const root = tmp("agent-v2-payload-");
  roots.push(root);
  for (const [file, content] of Object.entries(files)) put(root, file, content);
  return root;
}

const ERR_A = "src/math.ts(1,24): error TS7006: Parameter 'a' implicitly has an 'any' type.";
const ERR_B = "src/math.ts(1,27): error TS7006: Parameter 'b' implicitly has an 'any' type.";

describe("parseTscErrors", () => {
  test("reads located errors, ignores other lines and duplicates", () => {
    const parsed = parseTscErrors([ERR_A, ERR_A, "error TS6053: File not found.", "Found 2 errors", "C:\\p\\src\\x.ts(3,4): error TS2322: bad"]);
    expect(parsed.map((e) => [e.file, e.line, e.code])).toEqual([["src/math.ts", 1, "TS7006"], ["C:/p/src/x.ts", 3, "TS2322"]]);
  });

  test("the key ignores the position, so moving code on a line does not make an old error new", () => {
    const [a] = parseTscErrors([ERR_A]);
    const [moved] = parseTscErrors([ERR_A.replace("(1,24)", "(1,40)")]);
    expect(errorKey(a!)).toBe(errorKey(moved!));
  });
});

describe("buildPayload", () => {
  test("sends the error line with its neighbours, once per line", () => {
    const root = dir({ "src/math.ts": MATH_SRC });
    const built = buildPayload(root, parseTscErrors([ERR_A, ERR_B]));
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.spots).toHaveLength(1);
    expect(built.files).toEqual(["src/math.ts"]);
    expect(built.prompt).toContain("> 1| export function add(a, b) {");
    expect(built.prompt).toContain("  2|   return a + b;");
    expect(built.prompt.match(/ERROR TS7006/g)).toHaveLength(2);
  });

  test("redacts a secret that sits in the context lines", () => {
    const key = `sk-${"abcdefghij".repeat(3)}`;
    const root = dir({ "src/math.ts": `export function add(a, b) {\n  const k = "${key}";\n  return a + b;\n}\n` });
    const built = buildPayload(root, parseTscErrors([ERR_A]));
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.prompt).not.toContain(key);
      expect(built.prompt).toContain('const k = "__MQ1__";');
    }
  });

  test("sends nothing when the error line itself holds a secret", () => {
    const key = `sk-${"abcdefghij".repeat(3)}`;
    const root = dir({ "src/math.ts": `export function add(a, b = "${key}") {\n}\n` });
    const built = buildPayload(root, parseTscErrors([ERR_A]));
    expect(built).toEqual({ ok: false, reason: expect.stringContaining("holds a secret") });
  });

  test("sends nothing for files that are never sent, long lines, missing lines and too many places", () => {
    const root = dir({ "src/math.ts": MATH_SRC, "types/x.d.ts": "declare const x;\n", "src/long.ts": `const x = "${"a".repeat(300)}";\n`, "src/.env": "A=1\n" });
    expect(buildPayload(root, parseTscErrors(["types/x.d.ts(1,1): error TS7005: x"]))).toEqual({ ok: false, reason: expect.stringContaining("never sent") });
    expect(buildPayload(root, parseTscErrors(["src/.env(1,1): error TS7005: x"]))).toEqual({ ok: false, reason: expect.stringContaining("never sent") });
    expect(buildPayload(root, parseTscErrors(["src/long.ts(1,1): error TS7005: x"]))).toEqual({ ok: false, reason: expect.stringContaining("longer than") });
    expect(buildPayload(root, parseTscErrors(["src/math.ts(99,1): error TS7005: x"]))).toEqual({ ok: false, reason: expect.stringContaining("no line 99") });
    expect(buildPayload(root, parseTscErrors(["src/missing.ts(1,1): error TS7005: x"]))).toEqual({ ok: false, reason: expect.stringContaining("could not read") });
    const many = Array.from({ length: 11 }, (_, i) => `src/math.ts(${i + 1},1): error TS7005: x`);
    expect(buildPayload(dir({ "src/math.ts": "x\n".repeat(20) }), parseTscErrors(many))).toEqual({ ok: false, reason: expect.stringContaining("more than the limit") });
    expect(buildPayload(root, [])).toEqual({ ok: false, reason: expect.stringContaining("no new error") });
  });

  test("a request over the size cap is not sent", () => {
    const lines = Array.from({ length: 10 }, (_, i) => `function f${i}_${"p".repeat(150)}(a) {}`);
    const root = dir({ "src/math.ts": `${lines.join("\n")}\n` });
    const big = buildPayload(root, parseTscErrors(lines.map((_, i) => `src/math.ts(${i + 1},1): error TS7006: ${"m".repeat(250)}`)));
    expect(big).toEqual({ ok: false, reason: expect.stringContaining("over 12000") });
  });
});

describe("parseEdits", () => {
  const spots = (root: string): ReturnType<typeof buildPayload> => buildPayload(root, parseTscErrors([ERR_A]));

  function setup(source = MATH_SRC): { root: string; spots: NonNullable<Extract<ReturnType<typeof buildPayload>, { ok: true }>["spots"]> } {
    const root = dir({ "src/math.ts": source });
    const built = spots(root);
    if (!built.ok) throw new Error("payload");
    return { root, spots: built.spots };
  }

  const reply = (replacement: string, line = 1, file = "src/math.ts"): string => JSON.stringify({ edits: [{ file, line, replacement }] });

  test("replaces only the sent line and keeps the rest of the file", () => {
    const { root, spots: s } = setup();
    const parsed = parseEdits(reply(MATH_FIXED_LINE), s, root);
    expect(parsed.accepted).toBe(1);
    expect(parsed.edits).toEqual([{ file: "src/math.ts", content: MATH_SRC.replace("export function add(a, b) {", MATH_FIXED_LINE) }]);
  });

  test("keeps CRLF line endings", () => {
    const { root, spots: s } = setup(MATH_SRC.replace(/\n/g, "\r\n"));
    const parsed = parseEdits(reply(MATH_FIXED_LINE), s, root);
    expect(parsed.edits[0]?.content).toBe(MATH_SRC.replace("export function add(a, b) {", MATH_FIXED_LINE).replace(/\n/g, "\r\n"));
  });

  test("accepts a reply wrapped in a code fence", () => {
    const { root, spots: s } = setup();
    expect(parseEdits(`\`\`\`json\n${reply(MATH_FIXED_LINE)}\n\`\`\``, s, root).accepted).toBe(1);
  });

  test("discards a line that was not sent, a bad replacement and a file that changed", () => {
    const { root, spots: s } = setup();
    expect(parseEdits(reply(MATH_FIXED_LINE, 2), s, root).discarded[0]).toContain("not a line that was sent");
    expect(parseEdits(reply("export function add(a: any, b) {"), s, root).discarded[0]).toContain("contains any");
    expect(parseEdits(reply(MATH_FIXED_LINE, 1, "src/other.ts"), s, root).edits).toEqual([]);
    writeFileSync(join(root, "src/math.ts"), "export function add(a, b, c) {\n");
    expect(parseEdits(reply(MATH_FIXED_LINE), s, root).discarded[0]).toContain("changed since");
  });

  test("a reply that is not the asked JSON yields nothing", () => {
    const { root, spots: s } = setup();
    expect(parseEdits("sure, here you go", s, root).discarded[0]).toContain("not the JSON");
    expect(parseEdits('{"edits":"no"}', s, root).discarded[0]).toContain("not the JSON");
    expect(parseEdits('{"edits":[1,{"file":"a"}]}', s, root).accepted).toBe(0);
  });
});
