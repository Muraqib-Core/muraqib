import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { performAsyncAudit } from "../../../src/core/async-guard.js";
import { performDeadCodeAudit } from "../../../src/rules/dead-code-guard.js";

/** A rule that lists no extensions is ts-only: the same bad code in other extensions is not reported. */
describe("a rule keeps the extensions it was enabled on", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-ext-"));
    fs.mkdirSync(path.join(dir, "src"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const write = (name: string, body: string): void => fs.writeFileSync(path.join(dir, "src", name), body);

  it("reports a floating fetch in the enabled extensions and not in .js, .mjs and .cjs", () => {
    const body = "export async function load(): Promise<void> {\n  fetch('/x');\n}\n";
    for (const name of ["a.ts", "a.tsx", "a.jsx", "a.mts", "a.cts", "a.js", "a.mjs", "a.cjs"]) write(name, body);
    const files = performAsyncAudit(dir).findings.filter((f) => f.code === "ASYNC_FLOATING_PROMISE").map((f) => f.file).sort();
    expect(files).toEqual(["src/a.cts", "src/a.jsx", "src/a.mts", "src/a.ts", "src/a.tsx"]);
  });

  it("reports dead code in .ts only (the dead-code rules are not enabled elsewhere yet)", () => {
    const body = "export function f(): number {\n  return 1;\n  const x = 2;\n}\nexport function noop() {}\n";
    for (const name of ["a.ts", "a.tsx", "a.mts"]) write(name, body);
    const audit = performDeadCodeAudit(dir);
    const where = [...audit.unreachableBranches, ...audit.emptyFunctions, ...audit.unusedExports];
    expect(where.length).toBeGreaterThan(0);
    for (const entry of where) expect(entry.startsWith("src/a.ts:")).toBe(true);
  });
});
