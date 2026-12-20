import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { isCommonJsTypeScriptFile } from "../../../../src/core/helpers/ts-module-kind.js";

describe("isCommonJsTypeScriptFile", () => {
  let root: string;
  const put = (file: string, text: string): string => {
    const full = join(root, file);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
    return full;
  };
  const check = (file: string): boolean => isCommonJsTypeScriptFile(file, root, new Map(), new Map());

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "muraqib-tsmod-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  test.each(["commonjs", "CommonJS", "node16", "NodeNext"])("module %s in a package without type module is CommonJS", (module) => {
    put("package.json", "{}");
    put("tsconfig.json", JSON.stringify({ compilerOptions: { module } }));
    expect(check(put("src/a.ts", ""))).toBe(true);
    expect(check(put("src/b.tsx", ""))).toBe(true);
  });

  test.each(["esnext", "es2022", "preserve"])("module %s is not CommonJS", (module) => {
    put("tsconfig.json", JSON.stringify({ compilerOptions: { module } }));
    expect(check(put("src/a.ts", ""))).toBe(false);
  });

  test("a package that says type module is never CommonJS, whatever the tsconfig", () => {
    put("package.json", JSON.stringify({ type: "module" }));
    put("tsconfig.json", JSON.stringify({ compilerOptions: { module: "commonjs" } }));
    expect(check(put("src/a.ts", ""))).toBe(false);
  });

  test("no tsconfig, no module setting and a broken tsconfig leave the file undecided (false)", () => {
    expect(check(put("a/src/a.ts", ""))).toBe(false);
    put("b/tsconfig.json", JSON.stringify({ compilerOptions: { strict: true } }));
    expect(check(put("b/src/a.ts", ""))).toBe(false);
    put("c/tsconfig.json", "{ nope");
    expect(check(put("c/src/a.ts", ""))).toBe(false);
  });

  test("the nearest tsconfig wins, and module comes through a relative extends", () => {
    put("tsconfig.json", JSON.stringify({ compilerOptions: { module: "esnext" } }));
    put("pkg/tsconfig.base.json", JSON.stringify({ compilerOptions: { module: "commonjs" } }));
    put("pkg/tsconfig.json", JSON.stringify({ extends: "./tsconfig.base.json" }));
    expect(check(put("pkg/src/a.ts", ""))).toBe(true);
    expect(check(put("other/a.ts", ""))).toBe(false);
  });

  test("extensions: .cts is CommonJS, .mts and .js are not decided here", () => {
    put("tsconfig.json", JSON.stringify({ compilerOptions: { module: "commonjs" } }));
    expect(check(put("a.cts", ""))).toBe(true);
    expect(check(put("a.mts", ""))).toBe(false);
    expect(check(put("a.js", ""))).toBe(false);
  });
});
