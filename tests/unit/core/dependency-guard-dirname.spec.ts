import { afterEach, beforeEach, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { performDependencyAudit } from "../../../src/core/dependency-guard.js";
import { isEsModuleFile } from "../../../src/utils/module-kind.js";

describe("dependency-guard: __dirname is reported only where it does not exist", () => {
  let dir = "";

  const write = (rel: string, content: string): void => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };
  const dirnameReported = (file: string): boolean =>
    performDependencyAudit(dir).deprecatedImports.some((d) => d.includes(file) && d.includes("__dirname"));

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-dirname-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("still reports __dirname used in an ES module that does not declare it", () => {
    write("package.json", JSON.stringify({ type: "module" }));
    write("src/app.ts", `import path from "node:path";\nexport const views = path.join(__dirname, "views");\n`);
    write("src/util.js", `export const here = __dirname;\n`);
    expect(dirnameReported("src/app.ts")).toBe(true);
    expect(dirnameReported("src/util.js")).toBe(true);
  });

  test("does not report a file that declares __dirname from import.meta.url", () => {
    write("package.json", JSON.stringify({ type: "module" }));
    write(
      "src/app.ts",
      [
        `import { dirname, join } from "node:path";`,
        `import { fileURLToPath } from "node:url";`,
        `const __dirname = dirname(fileURLToPath(import.meta.url));`,
        `export const views = join(__dirname, "views");`,
      ].join("\n")
    );
    expect(dirnameReported("src/app.ts")).toBe(false);
  });

  test("does not report __dirname in a CommonJS project", () => {
    write("package.json", JSON.stringify({ name: "cjs-app" }));
    write("lib/a.js", `module.exports = require("path").join(__dirname, "x");\n`);
    write("src/b.ts", `export const here = __dirname;\n`);
    expect(dirnameReported("lib/a.js")).toBe(false);
    expect(dirnameReported("src/b.ts")).toBe(false);
  });

  test("isEsModuleFile follows extension first, then the nearest package.json", () => {
    write("package.json", JSON.stringify({ type: "module" }));
    write("pkg/package.json", JSON.stringify({ name: "inner" }));
    const cache = new Map<string, boolean>();
    expect(isEsModuleFile(path.join(dir, "a.mjs"), dir, cache)).toBe(true);
    expect(isEsModuleFile(path.join(dir, "a.cts"), dir, cache)).toBe(false);
    expect(isEsModuleFile(path.join(dir, "src", "a.ts"), dir, cache)).toBe(true);
    expect(isEsModuleFile(path.join(dir, "pkg", "a.ts"), dir, cache)).toBe(false);
  });
});
