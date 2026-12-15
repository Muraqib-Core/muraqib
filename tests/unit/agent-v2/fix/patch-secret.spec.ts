import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { makeSafePatch } from "../../../../src/agent-v2/fix/patch.js";
import { DEFAULT_FIXERS } from "../../../../src/agent-v2/fix/registry.js";
import { formatFixReport } from "../../../../src/agent-v2/fix/report.js";
import { runFixSession } from "../../../../src/agent-v2/fix/session.js";
import { fakeSecret } from "../support.js";

vi.setConfig({ testTimeout: 120_000 });

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});
function dir(): string {
  const root = mkdtempSync(join(tmpdir(), "agent-patch-secret-"));
  roots.push(root);
  return root;
}
function put(root: string, file: string, content: string): void {
  const target = join(root, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}
const SECRET = fakeSecret();
const lines = (...l: string[]): string => `${l.join("\n")}\n`;

/** Same file before and after a one-line edit on line 3, with the secret `distance` lines below it. */
function pair(distance: number): { before: string; after: string } {
  const filler = Array.from({ length: distance - 1 }, (_, i) => `// filler ${i}`);
  const make = (call: string): string => lines("async function save(): Promise<void> {}", "export async function go(): Promise<void> {", call, ...filler, `const key = "${SECRET}";`, "export const k = key;");
  return { before: make("  save();"), after: make("  await save();") };
}

describe("makeSafePatch", () => {
  test.each([
    [4, "the secret is outside 3 lines of context: the normal diff is kept"],
    [3, "the secret would be a context line at 3: a smaller context is used"],
    [2, "the secret would be a context line at 2: a smaller context is used"],
  ])("secret %i lines below the edit: no secret in the patch, and it still applies (%s)", (distance) => {
    const a = dir();
    const b = dir();
    const { before, after } = pair(distance);
    put(a, "src/a.ts", before);
    put(b, "src/a.ts", after);
    const { patch, omitted } = makeSafePatch(a, b, ["src/a.ts"]);
    expect(omitted).toEqual([]);
    expect(patch).toContain("+  await save();");
    expect(patch).not.toContain(SECRET);
    execFileSync("git", ["apply", "--check", "-"], { cwd: a, input: patch });
  });

  test("the secret on the very next line cannot be avoided: the file is left out and named", () => {
    const a = dir();
    const b = dir();
    const { before, after } = pair(1);
    put(a, "src/a.ts", before);
    put(b, "src/a.ts", after);
    put(a, "src/ok.ts", "export const a = 1;\n");
    put(b, "src/ok.ts", "export const a = 2;\n");
    const { patch, omitted } = makeSafePatch(a, b, ["src/ok.ts", "src/a.ts"]);
    expect(omitted).toEqual(["src/a.ts"]);
    expect(patch).toContain("src/ok.ts");
    expect(patch).not.toContain("src/a.ts");
    expect(patch).not.toContain(SECRET);
  });

  test("a changed line that holds the secret is left out", () => {
    const a = dir();
    const b = dir();
    put(a, "x.ts", `const k = "${SECRET}";\n`);
    put(b, "x.ts", `const k = "${SECRET}"; // moved\n`);
    expect(makeSafePatch(a, b, ["x.ts"])).toEqual({ patch: "", omitted: ["x.ts"] });
  });

  test("CRLF files keep their line endings in the patch", () => {
    const a = dir();
    const b = dir();
    const { before, after } = pair(4);
    put(a, "src/a.ts", before.replace(/\n/g, "\r\n"));
    put(b, "src/a.ts", after.replace(/\n/g, "\r\n"));
    const { patch } = makeSafePatch(a, b, ["src/a.ts"]);
    expect(patch).toContain("+  await save();\r\n");
    expect(patch).not.toContain(SECRET);
  });
});

describe("the repro from the bug report, end to end", () => {
  test("a floating promise right above a hardcoded secret: the written patch never holds the value", async () => {
    const root = dir();
    put(root, "package.json", JSON.stringify({ name: "p", version: "1.0.0" }));
    put(root, "src/server.ts", lines("async function save(): Promise<void> {}", "export async function handler(): Promise<void> {", "  save();", `  const stripeKey = "${SECRET}";`, "  console.log(stripeKey);", "}"));
    const result = await runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS });
    expect(result.patch).not.toContain(SECRET);
    expect(result.patchOmitted).toEqual(["src/server.ts"]);
    const report = formatFixReport(result, "/tmp/x/fix.patch");
    expect(report).not.toContain(SECRET);
    expect(report).toContain("Not in the patch file (a line they change holds a secret): src/server.ts - use --apply for these");
  });

  test("with room between them the floating-promise fix stays in the patch", async () => {
    const root = dir();
    put(root, "package.json", JSON.stringify({ name: "p", version: "1.0.0" }));
    put(root, "src/server.ts", lines("async function save(): Promise<void> {}", "export async function handler(): Promise<void> {", "  save();", "  // a", "  // b", "  // c", "  // d", `  const stripeKey = "${SECRET}";`, "  console.log(stripeKey);", "}"));
    const result = await runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS });
    expect(result.patchOmitted).toBeUndefined();
    expect(result.patch).toContain("+  await save();");
    expect(result.patch).not.toContain(SECRET);
    execFileSync("git", ["apply", "--check", "-"], { cwd: root, input: result.patch });
  });
});
