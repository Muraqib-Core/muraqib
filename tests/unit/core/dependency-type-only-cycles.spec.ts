import { afterEach, beforeEach, describe, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { DependencyGuard, performDependencyAudit } from "../../../src/core/dependency-guard.js";

const REPO_TYPESCRIPT = path.dirname(createRequire(import.meta.url).resolve("typescript/package.json"));

let root = "";

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "type-only-audit-"));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function write(files: Record<string, string>): void {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

describe("dependency audit with type-only cycles", () => {
  const files = {
    "package.json": '{ "name": "p", "version": "1.0.0" }',
    "src/a.ts": 'import { B } from "./b.js";\nexport interface A { b: B }\n',
    "src/b.ts": 'import { makeA } from "./a.js";\nexport class B { a = makeA; }\n',
  };

  test("without typescript the cycle is still reported and the note says the check was skipped", async () => {
    write(files);
    expect(performDependencyAudit(root).circularDependencies).toHaveLength(1);
    const result = await new DependencyGuard({ targetPath: root }).execute();
    expect(result.issues.some((issue) => issue.code === "DEPENDENCY_CIRCULAR")).toBe(true);
    expect(result.message).toContain("type-only import filtering skipped");
  });

  test("with typescript the type-only cycle is dropped and counted in one line", async () => {
    write(files);
    fs.mkdirSync(path.join(root, "node_modules"));
    fs.symlinkSync(REPO_TYPESCRIPT, path.join(root, "node_modules", "typescript"), "dir");
    const result = await new DependencyGuard({ targetPath: root }).execute();
    expect(result.issues.some((issue) => issue.code === "DEPENDENCY_CIRCULAR")).toBe(false);
    expect(result.message).toBe("No dependency issues detected; 1 import cycle(s) that exist only in types were ignored");
  });
});
