import { afterEach, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { performAsyncAudit } from "../../../src/core/async-guard.js";
import { AsyncExportIndex } from "../../../src/utils/async-export-index.js";
import { blankJsxText } from "../../../src/utils/jsx-text.js";
import { KIND_CODE, KIND_COMMENT, KIND_STRING, classifyCode } from "../../../src/utils/source-code-mask.js";
import { performDeadCodeAudit } from "../../../src/rules/dead-code-guard.js";

const dirs: string[] = [];

function project(source: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-speed-"));
  dirs.push(dir);
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "p" }));
  fs.writeFileSync(path.join(dir, "src", "a.ts"), source);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** Text of about 600 KB; each of these took from 10 seconds to over a minute and a half. */
const fill = (unit: string): string => unit.repeat(Math.floor(600_000 / unit.length));

const asyncNames = (exporter: string): string[] =>
  [...new AsyncExportIndex([
    { relativePath: "src/b.ts", content: 'import { load } from "./a";' },
    { relativePath: "src/a.ts", content: exporter },
  ]).importedAsyncNames("src/b.ts")];

describe("a hostile source file is read quickly", () => {
  test.each<[string, () => unknown]>([
    ["unclosed block comments", () => classifyCode(fill("/*\n"))],
    ["escaped backticks", () => classifyCode(`\`${fill("\\`")}`)],
    ["unclosed JSX attributes", () => blankJsxText(fill("<a b={\n"))],
    ["exported constants without a value", () => asyncNames(fill("export const a:\n"))],
    ["typed names without a value", () => performAsyncAudit(project(fill("a: b\n")))],
    ["unclosed parameter lists", () => performDeadCodeAudit(project(fill("function a(\n")))],
    ["exported types", () => performDeadCodeAudit(project(Array.from({ length: 40_000 }, (_, i) => `export type T${i} = 1;\n`).join("")))],
  ])("%s", (_name, run) => {
    const started = performance.now();
    run();
    expect(performance.now() - started).toBeLessThan(8000);
  }, 120_000);
});

describe("what is still read", () => {
  test("code after an opener that is never closed", () => {
    const source = 'a /* b "c" `d` e';
    const kinds = classifyCode(source);
    expect(kinds[source.indexOf("b")]).toBe(KIND_CODE);
    expect(kinds[source.indexOf("c")]).toBe(KIND_STRING);
    expect(kinds[source.indexOf("d")]).toBe(KIND_STRING);
    const template = "a ` b /* c */ d // e";
    const templateKinds = classifyCode(template);
    expect(templateKinds[template.indexOf("b")]).toBe(KIND_CODE);
    expect(templateKinds[template.indexOf("c")]).toBe(KIND_COMMENT);
    expect(templateKinds[template.indexOf("e")]).toBe(KIND_COMMENT);
  });

  test("an async export with a long type", () => {
    expect(asyncNames(`export const load: (options: { ${"name: string; ".repeat(50)} }) = async (o) => o;`)).toEqual(["load"]);
  });

  test("a type that its own file uses is not an unused export; one mentioned once is", () => {
    const dir = project("export type Used = 1;\nexport type Alone = 2;\nconst x: Used = 1;\nconsole.log(x);\n");
    expect(performDeadCodeAudit(dir).unusedExports).toEqual(["src/a.ts:2 (Alone)"]);
  });
});
