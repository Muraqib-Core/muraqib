import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { performAsyncAudit } from "../../../src/core/async-guard.js";
import { performDeadCodeAudit } from "../../../src/rules/dead-code-guard.js";

/** A rule that lists no extensions is ts-only: the same bad code in other extensions is not reported. */
describe("rules without an extension list stay ts-only", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-ext-"));
    fs.mkdirSync(path.join(dir, "src"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const write = (name: string, body: string): void => fs.writeFileSync(path.join(dir, "src", name), body);

  it("reports a floating fetch in .ts and ignores the same line in .tsx/.jsx/.mts/.js", () => {
    const body = "export async function load(): Promise<void> {\n  fetch('/x');\n}\n";
    for (const name of ["a.ts", "a.tsx", "a.jsx", "a.mts", "a.cts", "a.js", "a.mjs"]) write(name, body);
    const files = performAsyncAudit(dir).findings.filter((f) => f.code === "ASYNC_FLOATING_PROMISE").map((f) => f.file);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(file).toBe("src/a.ts");
  });

  it("reports dead code in .ts only", () => {
    const body = "export function f(): number {\n  return 1;\n  const x = 2;\n}\nexport function noop() {}\n";
    for (const name of ["a.ts", "a.tsx", "a.mts"]) write(name, body);
    const audit = performDeadCodeAudit(dir);
    const where = [...audit.unreachableBranches, ...audit.emptyFunctions, ...audit.unusedExports];
    expect(where.length).toBeGreaterThan(0);
    for (const entry of where) expect(entry.startsWith("src/a.ts:")).toBe(true);
  });
});
