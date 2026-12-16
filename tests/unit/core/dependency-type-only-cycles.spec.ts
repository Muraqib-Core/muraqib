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
    expect(result.message).toContain("type-only import filtering skipped (typescript was not found in the project)");
    expect(result.message).not.toContain("was found but");
  });

  test("a typescript without the compiler API is named with its version and the verified versions", async () => {
    write(files);
    write({
      "node_modules/typescript/package.json": '{ "name": "typescript", "version": "7.0.2", "main": "index.js" }',
      "node_modules/typescript/index.js": 'module.exports = { version: "7.0.2" };\n',
    });
    const result = await new DependencyGuard({ targetPath: root }).execute();
    expect(result.issues.some((issue) => issue.code === "DEPENDENCY_CIRCULAR")).toBe(true);
    expect(result.message).toContain(
      "typescript 7.0.2 was found but does not provide the API needed for type-only filtering; install @typescript/typescript6 next to it (npm i -D @typescript/typescript6) or use typescript 5.9.3 / 6.0.3"
    );
    expect(result.message).not.toContain("was not found");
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

/** Installs `@typescript/typescript6` as a stub that re-exports the repository's own typescript 6.x (real `transpileModule`). */
function installCompatPackage(): void {
  write({
    "node_modules/@typescript/typescript6/package.json": '{ "name": "@typescript/typescript6", "version": "6.0.2", "main": "index.js" }',
    "node_modules/@typescript/typescript6/index.js": `module.exports = require(${JSON.stringify(REPO_TYPESCRIPT)});\n`,
  });
}

describe("dependency audit with @typescript/typescript6", () => {
  const files = {
    "package.json": '{ "name": "p", "version": "1.0.0" }',
    "src/a.ts": 'import { B } from "./b.js";\nexport interface A { b: B }\n',
    "src/b.ts": 'import { makeA } from "./a.js";\nexport class B { a = makeA; }\n',
  };
  const API_LESS = {
    "node_modules/typescript/package.json": '{ "name": "typescript", "version": "7.0.2", "main": "index.js" }',
    "node_modules/typescript/index.js": 'module.exports = { version: "7.0.2" };\n',
  };

  test("typescript 7 with the compat package: the cycle is ignored and the note names the compiler and its version", async () => {
    write(files);
    write(API_LESS);
    installCompatPackage();
    const result = await new DependencyGuard({ targetPath: root }).execute();
    expect(result.issues.some((issue) => issue.code === "DEPENDENCY_CIRCULAR")).toBe(false);
    expect(result.message).toBe(
      `No dependency issues detected; 1 import cycle(s) that exist only in types were ignored; type-only import filtering used @typescript/typescript6 (typescript ${String(createRequire(import.meta.url)("typescript").version)})`
    );
  });

  test("typescript 7 alone: the cycle stays and the message gives the exact install command", async () => {
    write(files);
    write(API_LESS);
    const audit = performDependencyAudit(root);
    expect(audit.circularDependencies).toHaveLength(1);
    expect(audit.typeOnlyFilterCompat).toBeUndefined();
    const result = await new DependencyGuard({ targetPath: root }).execute();
    expect(result.message).toContain("typescript 7.0.2 was found but does not provide the API needed for type-only filtering;");
    expect(result.message).toContain("install @typescript/typescript6 next to it (npm i -D @typescript/typescript6) or use typescript 5.9.3 / 6.0.3");
  });

  test("typescript 6 alone: no compiler note is added", async () => {
    write(files);
    fs.mkdirSync(path.join(root, "node_modules"));
    fs.symlinkSync(REPO_TYPESCRIPT, path.join(root, "node_modules", "typescript"), "dir");
    const result = await new DependencyGuard({ targetPath: root }).execute();
    expect(result.message).not.toContain("type-only import filtering used");
  });

  test("an unreadable typescript manifest says typescript was not found", async () => {
    write(files);
    write({ "node_modules/typescript/package.json": "{ not json" });
    const result = await new DependencyGuard({ targetPath: root }).execute();
    expect(result.message).toContain("type-only import filtering skipped (typescript was not found in the project)");
  });
});
