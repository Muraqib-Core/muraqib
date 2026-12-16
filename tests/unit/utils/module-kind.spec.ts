import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isJavaScriptFamily, topLevelAwaitAllowed } from "../../../src/utils/module-kind.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "module-kind-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function write(name: string, content: string): string {
  const full = path.join(dir, name);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  return full;
}

describe("isJavaScriptFamily", () => {
  it.each(["a.js", "src/b.mjs", "c.cjs", "D.JS", "src\\e.js"])("%s is plain JavaScript", (file) => {
    expect(isJavaScriptFamily(file)).toBe(true);
  });

  it.each(["a.ts", "b.tsx", "c.jsx", "d.mts", "e.json", "Makefile"])("%s is not", (file) => {
    expect(isJavaScriptFamily(file)).toBe(false);
  });
});

describe("topLevelAwaitAllowed", () => {
  it("is not legal in a .js file of a CommonJS package or of a package without a type", () => {
    write("package.json", '{ "name": "app" }');
    write("commonjs/package.json", '{ "type": "commonjs" }');
    expect(topLevelAwaitAllowed(write("a.js", ""), dir, new Map())).toBe(false);
    expect(topLevelAwaitAllowed(write("commonjs/a.js", ""), dir, new Map())).toBe(false);
  });

  it("is not legal in a .cjs file even when the package is an ES module", () => {
    write("package.json", '{ "type": "module" }');
    expect(topLevelAwaitAllowed(write("a.cjs", ""), dir, new Map())).toBe(false);
  });

  it("is legal in a .mjs file and in a .js file of an ES module package", () => {
    write("package.json", '{ "type": "module" }');
    write("legacy/package.json", '{ "type": "commonjs" }');
    const cache = new Map<string, boolean>();
    expect(topLevelAwaitAllowed(write("a.mjs", ""), dir, cache)).toBe(true);
    expect(topLevelAwaitAllowed(write("src/a.js", ""), dir, cache)).toBe(true);
    expect(topLevelAwaitAllowed(write("legacy/a.js", ""), dir, cache)).toBe(false);
  });

  it("keeps the old answer for TypeScript and JSX", () => {
    write("package.json", '{ "name": "app" }');
    for (const name of ["a.ts", "a.tsx", "a.jsx", "a.mts"]) expect(topLevelAwaitAllowed(write(name, ""), dir, new Map())).toBe(true);
  });
});
