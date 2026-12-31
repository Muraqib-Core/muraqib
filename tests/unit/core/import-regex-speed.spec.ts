import { describe, expect, test } from "vitest";
import { extractImportSpecifiers } from "../../../src/core/helpers/import-graph.js";
import { collectBindings } from "../../../src/utils/declared-bindings.js";
import { AsyncExportIndex } from "../../../src/utils/async-export-index.js";

const asyncNames = (importer: string): string[] => {
  const index = new AsyncExportIndex([
    { relativePath: "src/a.ts", content: importer },
    { relativePath: "src/b.ts", content: "export async function load(): Promise<void> {}\nexport async function type(): Promise<void> {}\n" },
  ]);
  return [...index.importedAsyncNames("src/a.ts")];
};

describe("import clauses", () => {
  test.each([
    'import { load } from "./b";',
    'import {\n  load,\n} from "./b";',
    'import def, { load } from "./b";',
    'import    {load}    from"./b";',
    'import def,{ load }from "./b";',
  ])("%s", (source) => {
    expect(extractImportSpecifiers(source, { includeTypeOnly: false })).toEqual(["./b"]);
    expect(collectBindings(source.replace(/"[^"]*"/, '""')).imported.get("load")).toBe(1);
    expect(asyncNames(source)).toEqual(["load"]);
  });

  test("a binding renamed from `import` or to `export` is still read", () => {
    expect(extractImportSpecifiers('export { x as export, y } from "./b";', { includeTypeOnly: false })).toEqual(["./b"]);
    expect(extractImportSpecifiers('export { default as x, z as default } from "./b";', { includeTypeOnly: false })).toEqual(["./b"]);
  });

  test.each([
    'export * from "./b";',
    'export * as ns from "./b";',
    'export { a as default } from "./b";',
    'import * as ns from "./b";',
    'import{ a }from "./b";',
    'import $store, * as all from "./b";',
    'import defer * as ns from "./b";',
    'import typeof X from "./b";',
    'import type from "./b";',
  ])("%s is still a dependency", (source) => {
    expect(extractImportSpecifiers(source, { includeTypeOnly: false })).toEqual(["./b"]);
  });

  test("a member is found after blank lines, modifiers and a generator star", () => {
    const { declared } = collectBindings("class A {\n\n\n  private static load = 1;\n\n  *walk() {}\n  async * read(a) {}\n}");
    expect(["load", "walk", "read"].map((name) => declared.get(name))).toEqual([1, 1, 1]);
  });

  // A repeated keyword or a long run of spaces must not make the scan quadratic: these took 10 to 30 seconds.
  test.each([
    ["repeated import", "import ".repeat(60_000)],
    ["repeated import from", "import a from ".repeat(30_000)],
    ["spaces after import", `import${" ".repeat(200_000)}x`],
    ["spaces in a clause", `import a${" ".repeat(200_000)}x`],
    ["repeated export", "export ".repeat(60_000)],
    ["repeated import as", "import as ".repeat(40_000)],
    ["repeated import with a brace", "import { ".repeat(40_000)],
    ["repeated import default and", "import a, ".repeat(40_000)],
    ["import inside one long word", "import-".repeat(40_000)],
    ["export inside one long word", "export:".repeat(40_000)],
    ["import next to a non-ASCII letter", "import\u00e9".repeat(40_000)],
    ["blank lines", "\n".repeat(100_000)],
    ["repeated modifiers", "public\n".repeat(20_000)],
    ["a long indent", `\n${" ".repeat(100_000)}!`],
  ])("%s is scanned quickly", (_name, source) => {
    const started = performance.now();
    extractImportSpecifiers(source, { includeTypeOnly: false });
    collectBindings(source);
    asyncNames(source);
    expect(performance.now() - started).toBeLessThan(5000);
  });
});
