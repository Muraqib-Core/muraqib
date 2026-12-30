import { afterEach, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { performDependencyAudit } from "../../../src/core/dependency-guard.js";
import { collectUsages } from "../../../src/core/env-docs-guard.js";

const dirs: string[] = [];

function project(files: Record<string, string>, manifest: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-ext-"));
  dirs.push(dir);
  for (const [name, content] of Object.entries({ "package.json": JSON.stringify({ name: "p", ...manifest }), ...files })) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

function codes(dir: string): string[] {
  return performDependencyAudit(dir).findings.map((finding) => finding.code);
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const EXTENSIONS = ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"] as const;

describe.each(EXTENSIONS)("a .%s project", (ext) => {
  test("has its import cycle reported", () => {
    const dir = project({
      [`src/a.${ext}`]: `import { b } from "./b.${ext}";\nexport const a = () => b;\n`,
      [`src/b.${ext}`]: `import { a } from "./a.${ext}";\nexport const b = () => a;\n`,
    });
    expect(codes(dir)).toEqual(["DEPENDENCY_CIRCULAR"]);
  });

  test("has its deprecated API reported", () => {
    expect(codes(project({ [`src/a.${ext}`]: `url.parse("x");\n` }))).toEqual(["DEPENDENCY_DEPRECATED_API"]);
  });

  test("has its environment reads collected", () => {
    const dir = project({ [`src/a.${ext}`]: `export const key = process.env.API_HOST;\n` });
    expect([...collectUsages(dir).keys()]).toEqual(["API_HOST"]);
  });
});

describe("what stays silent", () => {
  test.each(["d.ts", "d.mts", "d.cts"])("a .%s declaration file", (ext) => {
    expect(codes(project({ [`src/types.${ext}`]: `url.parse("x");\n` }))).toEqual([]);
  });

  test.each(["tsx", "jsx"])("an asset require() in a .%s component", (ext) => {
    expect(codes(project({ [`src/a.${ext}`]: `export const logo = require("./logo.png");\n` }))).toEqual([]);
  });

  test.each(["tsx", "jsx"])("code written as JSX text in a .%s file", (ext) => {
    const dir = project({ [`src/a.${ext}`]: `export const A = () => <p>Call url.parse and read process.env.HOST first</p>;\n` });
    expect(codes(dir)).toEqual([]);
    expect([...collectUsages(dir).keys()]).toEqual([]);
  });

  test.each(["tsx", "jsx", "js"])("an import written as JSX text in a .%s file", (ext) => {
    const dir = project({
      [`src/docs.${ext}`]: `export const Docs = () => <pre>const x = require("./use.js"); import qs from "querystring"</pre>;\n`,
      "src/use.ts": `import { Docs } from "./docs.js";\nexport const use = Docs;\n`,
      "src/other.jsx": `import { Docs } from "./docs.jsx";\nexport const use = Docs;\n`,
    });
    expect(codes(dir)).toEqual([]);
  });

  test("but an import after JSX text with an apostrophe or a backtick is still read", () => {
    const dir = project({
      "src/a.tsx": "export const A = () => <p>it's a ` mark</p>;\nexport const load = () => import(\"./b.js\");\n",
      "src/b.ts": `import { A } from "./a.js";\nexport const b = A;\n`,
    });
    expect(codes(dir)).toEqual(["DEPENDENCY_CIRCULAR"]);
  });

  test.each(["mjs", "js", "mts"])("require() made with createRequire in a .%s ES module", (ext) => {
    const source = `import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\nrequire("x");\n`;
    expect(codes(project({ [`src/a.${ext}`]: source }, { type: "module" }))).toEqual([]);
  });

  test("require() in a .cjs file", () => {
    expect(codes(project({ "src/a.cjs": `require("x");\n` }, { type: "module" }))).toEqual([]);
  });
});
