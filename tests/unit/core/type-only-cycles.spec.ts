import { afterEach, beforeEach, describe, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import {
  dropTypeOnlyCycles,
  type CycleFile,
  type TypeScriptApi,
} from "../../../src/core/helpers/type-only-cycles.js";

const repoRequire = createRequire(import.meta.url);
const realTs = repoRequire("typescript") as TypeScriptApi;

let root = "";

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "type-only-cycles-"));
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

/** Runs the filter on the cycles of a small project; every named file is a graph node. */
function filter(cycles: string[][], loadTypeScript: (() => TypeScriptApi | undefined) | undefined = () => realTs) {
  const files = new Map<string, CycleFile>();
  const read = (node: string): CycleFile | undefined => {
    if (!files.has(node) && fs.existsSync(path.join(root, node))) {
      files.set(node, { path: path.join(root, node), content: fs.readFileSync(path.join(root, node), "utf-8") });
    }
    return files.get(node);
  };
  return dropTypeOnlyCycles({
    cycles,
    projectRoot: root,
    fileOf: read,
    resolveTarget: (from, specifier) => {
      const target = path.relative(root, path.resolve(path.dirname(from.path), specifier.replace(/\.js$/, ".ts")));
      return read(target) === undefined ? undefined : target.split(path.sep).join("/");
    },
    ...(loadTypeScript === undefined ? {} : { loadTypeScript }),
  });
}

const CYCLE = [["a.ts", "b.ts", "a.ts"]];

describe("dropTypeOnlyCycles", () => {
  test("drops a cycle whose edge is an import used only as a type", () => {
    write({
      "a.ts": 'import { B } from "./b.js";\nexport interface A { b: B }\n',
      "b.ts": 'import { makeA } from "./a.js";\nexport class B { a = makeA; }\n',
    });
    const result = filter(CYCLE);
    expect(result).toEqual({ cycles: [], dropped: 1, skipped: false });
  });

  test("keeps a cycle whose edges are all value imports", () => {
    write({
      "a.ts": 'import { b } from "./b.js";\nexport const a = (): unknown => b;\n',
      "b.ts": 'import { a } from "./a.js";\nexport const b = (): unknown => a;\n',
    });
    expect(filter(CYCLE)).toEqual({ cycles: CYCLE, dropped: 0, skipped: false });
  });

  test("drops a longer cycle in which a single edge is type-only", () => {
    write({
      "a.ts": 'import { b } from "./b.js";\nexport const a = (): unknown => b;\n',
      "b.ts": 'import { C } from "./c.js";\nexport const b = (x: C): C => x;\n',
      "c.ts": 'import { a } from "./a.js";\nexport class C { v = a; }\n',
    });
    const result = filter([["a.ts", "b.ts", "c.ts", "a.ts"]]);
    expect(result.dropped).toBe(1);
    expect(result.cycles).toEqual([]);
  });

  test.each([
    ["a target newer than Muraqib's TypeScript", '"target": "es2099"'],
    ["an option Muraqib's TypeScript does not know", '"someLaterOption": true'],
  ])("keeps the other options of a tsconfig with %s", (_name, option) => {
    write({
      "tsconfig.json": `{ "compilerOptions": { ${option}, "verbatimModuleSyntax": true } }`,
      "a.ts": 'import { B } from "./b.js";\nexport interface A { b: B }\n',
      "b.ts": 'import { A } from "./a.js";\nexport interface B { a: A }\n',
    });
    // verbatimModuleSyntax keeps both imports at run time, so the cycle is real.
    expect(filter(CYCLE)).toEqual({ cycles: CYCLE, dropped: 0, skipped: false });
  });

  test("keeps an import that decorator metadata needs (tsconfig turns it on)", () => {
    write({
      "tsconfig.json": '{ "compilerOptions": { "experimentalDecorators": true, "emitDecoratorMetadata": true } }',
      "a.ts": 'import { B } from "./b.js";\ndeclare function Injectable(): ClassDecorator;\n@Injectable()\nexport class A { constructor(readonly b: B) {} }\n',
      "b.ts": 'import { A } from "./a.js";\nexport class B { a = A; }\n',
    });
    expect(filter(CYCLE).dropped).toBe(0);
  });

  test("the same undecorated constructor parameter type is erased", () => {
    write({
      "tsconfig.json": '{ "compilerOptions": { "experimentalDecorators": true, "emitDecoratorMetadata": true } }',
      "a.ts": 'import { B } from "./b.js";\nexport class A { constructor(readonly b: B) {} }\n',
      "b.ts": 'import { A } from "./a.js";\nexport class B { a = A; }\n',
    });
    expect(filter(CYCLE).dropped).toBe(1);
  });

  test("keeps the import under verbatimModuleSyntax, which tsc does not erase", () => {
    write({
      "tsconfig.json": '{ "compilerOptions": { "verbatimModuleSyntax": true } }',
      "a.ts": 'import { B } from "./b.js";\nexport const x = (b: B): B => b;\n',
      "b.ts": 'import { x } from "./a.js";\nexport class B { v = x; }\n',
    });
    expect(filter(CYCLE).dropped).toBe(0);
  });

  test("reads the options through an extended tsconfig", () => {
    write({
      "base.json": '{ "compilerOptions": { "verbatimModuleSyntax": true } }',
      "tsconfig.json": '{ "extends": "./base.json" }',
      "a.ts": 'import { B } from "./b.js";\nexport const x = (b: B): B => b;\n',
      "b.ts": 'import { x } from "./a.js";\nexport class B { v = x; }\n',
    });
    expect(filter(CYCLE).dropped).toBe(0);
  });

  test("changes nothing when the bundled typescript cannot be loaded", () => {
    write({
      "a.ts": 'import { B } from "./b.js";\nexport interface A { b: B }\n',
      "b.ts": 'import { makeA } from "./a.js";\nexport class B { a = makeA; }\n',
    });
    expect(filter(CYCLE, () => undefined)).toEqual({ cycles: CYCLE, dropped: 0, skipped: true });
  });

  test("an empty cycle list never reports a skipped check", () => {
    expect(filter([], () => undefined)).toEqual({ cycles: [], dropped: 0, skipped: false });
  });

  test("cycles of JavaScript files only never load typescript and never report a skipped check", () => {
    write({ "a.js": 'import "./b.js";\n', "b.js": 'import "./a.js";\n' });
    const cycles = [["a.js", "b.js", "a.js"]];
    expect(filter(cycles, () => undefined)).toEqual({ cycles, dropped: 0, skipped: false });
  });

  test("an unreadable tsconfig falls back to safe defaults", () => {
    write({
      "tsconfig.json": "{ this is not json",
      "a.ts": 'import { B } from "./b.js";\nexport interface A { b: B }\n',
      "b.ts": 'import { makeA } from "./a.js";\nexport class B { a = makeA; }\n',
    });
    expect(filter(CYCLE).dropped).toBe(1);
  });

  test("without a readable tsconfig a decorated file keeps its imports", () => {
    write({
      "tsconfig.json": "{ this is not json",
      "a.ts": 'import { B } from "./b.js";\ndeclare function Injectable(): ClassDecorator;\n@Injectable()\nexport class A { constructor(readonly b: B) {} }\n',
      "b.ts": 'import { A } from "./a.js";\nexport class B { a = A; }\n',
    });
    expect(filter(CYCLE).dropped).toBe(0);
  });

  test("a tsconfig that extends a file that does not exist counts as unreadable", () => {
    write({
      "tsconfig.json": '{ "extends": "./missing.json", "compilerOptions": { "verbatimModuleSyntax": true } }',
      "a.ts": 'import { B } from "./b.js";\ndeclare function Injectable(): ClassDecorator;\n@Injectable()\nexport class A { constructor(readonly b: B) {} }\n',
      "b.ts": 'import { A } from "./a.js";\nexport class B { a = A; }\n',
    });
    expect(filter(CYCLE).dropped).toBe(0);
  });

  test("a JavaScript edge always counts as a runtime import", () => {
    write({
      "a.js": 'import { B } from "./b.js";\nexport const a = 1;\n',
      "b.js": 'import { a } from "./a.js";\nexport const B = a;\n',
    });
    expect(filter([["a.js", "b.js", "a.js"]]).dropped).toBe(0);
  });

  test("a side-effect import and a re-export stay runtime edges", () => {
    write({
      "a.ts": 'import "./b.js";\nexport const a = 1;\n',
      "b.ts": 'export { a } from "./a.js";\n',
    });
    expect(filter(CYCLE).dropped).toBe(0);
  });

  test("a transpile failure keeps the cycle", () => {
    write({ "a.ts": 'import { B } from "./b.js";\nexport type A = B;\n', "b.ts": 'import { A } from "./a.js";\nexport type B = A;\n' });
    const broken = { ...realTs, transpileModule: (): never => { throw new Error("boom"); } };
    expect(filter(CYCLE, () => broken).dropped).toBe(0);
  });
});

/** Code that records that it ran: what a malicious package of an audited project could do. */
const payload = (marker: string): string => `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "executed");\n`;

describe("nothing from the audited project is executed", () => {
  const TYPE_ONLY: Readonly<Record<string, string>> = {
    "a.ts": 'import { B } from "./b.js";\nexport interface A { b: B }\n',
    "b.ts": 'import { makeA } from "./a.js";\nexport class B { a = makeA; }\n',
  };

  test("a `tsconfig` that extends a package or a script reads it as data only", () => {
    const marker = path.join(root, "executed.txt");
    write({
      ...TYPE_ONLY,
      "tsconfig.json": '{ "extends": ["evil", "./evil.js"], "compilerOptions": { "plugins": [{ "name": "evil" }] } }',
      "evil.js": payload(marker),
      "node_modules/evil/package.json": '{ "name": "evil", "version": "1.0.0", "main": "index.js", "tsconfig": "index.js" }',
      "node_modules/evil/index.js": payload(marker),
    });
    filter(CYCLE, undefined);
    expect(fs.existsSync(marker)).toBe(false);
  });
});
