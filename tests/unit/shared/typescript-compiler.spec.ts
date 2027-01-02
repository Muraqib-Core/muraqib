import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, test } from "vitest";
import { loadTypeScript } from "../../../src/shared/typescript-compiler.js";

const SRC = join(import.meta.dirname, "../../../src");
const ADAPTER = "shared/typescript-compiler.ts";

/**
 * A module specifier naming the compiler: accepts `from "typescript"`, `import("typescript/sync")` and
 * `require.resolve('typescript/package.json')`; rejects `const PACKAGE = "typescript"` and `language: "typescript"`.
 * Tester: https://regex101.com/?regex=(%3F%3Afrom%7Cimport%7C(%3F%3Arequire%7Cresolve%7Cload)%5Cw*%5Cs*%5C(%7C%5C)%5Cs*%5C()%5Cs*%5B%22%27%60%5Dtypescript(%3F%3A%5B%22%27%60%5D%7C%5C%2F)
 */
const COMPILER_SPECIFIER = /(?:\bfrom|\bimport|(?:\bimport|require|resolve|\bload)\w*\s*\(|\)\s*\()\s*["'`]typescript(?:["'`]|\/)/i;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.[cm]?[jt]sx?$/.test(entry.name) ? [path] : [];
  });
}

describe("typescript-compiler", () => {
  test("loads the compiler API of Muraqib's own dependency", () => {
    expect(typeof loadTypeScript().createSourceFile).toBe("function");
  });

  test.each([
    'import type ts from "typescript";',
    'const { default: api } = await import("typescript");',
    'import "typescript";',
    'const api = createRequire(import.meta.url)("typescript");',
    'const api = load("typescript/sync");',
    'require.resolve("typescript/package.json")',
    'export * from "typescript/ast";',
  ])("the guard catches %s", (line) => {
    expect(line).toMatch(COMPILER_SPECIFIER);
  });

  test("no other file under src/ reaches for the compiler itself", () => {
    const offenders = sourceFiles(SRC)
      .map((file) => relative(SRC, file).split(sep).join("/"))
      .filter((file) => file !== ADAPTER && COMPILER_SPECIFIER.test(readFileSync(join(SRC, file), "utf8")));
    expect(offenders, `use src/${ADAPTER} instead`).toEqual([]);
  });
});
