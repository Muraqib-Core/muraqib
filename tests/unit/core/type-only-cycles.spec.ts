import { afterEach, beforeEach, describe, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import {
  dropTypeOnlyCycles,
  loadProjectCompiler,
  loadProjectTypeScript,
  readInstalledTypeScriptVersion,
  type CycleFile,
  type TypeScriptApi,
} from "../../../src/core/helpers/type-only-cycles.js";

const repoRequire = createRequire(import.meta.url);
const realTs = repoRequire("typescript") as TypeScriptApi;
const REPO_TYPESCRIPT = path.dirname(repoRequire.resolve("typescript/package.json"));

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

  test("changes nothing when typescript cannot be resolved", () => {
    write({
      "a.ts": 'import { B } from "./b.js";\nexport interface A { b: B }\n',
      "b.ts": 'import { makeA } from "./a.js";\nexport class B { a = makeA; }\n',
    });
    expect(filter(CYCLE, () => undefined)).toEqual({ cycles: CYCLE, dropped: 0, skipped: true });
  });

  test("reports the version of a typescript that was found but cannot be used", () => {
    write({
      "a.ts": 'import { B } from "./b.js";\nexport interface A { b: B }\n',
      "b.ts": 'import { makeA } from "./a.js";\nexport class B { a = makeA; }\n',
    });
    fs.mkdirSync(path.join(root, "node_modules", "typescript"), { recursive: true });
    fs.writeFileSync(path.join(root, "node_modules", "typescript", "package.json"), '{ "name": "typescript", "version": "7.0.2" }');
    expect(readInstalledTypeScriptVersion(root)).toBe("7.0.2");
    expect(filter(CYCLE, () => undefined)).toEqual({ cycles: CYCLE, dropped: 0, skipped: true, unsupportedVersion: "7.0.2" });
  });

  test("reports no version when typescript is not installed or its manifest is unreadable", () => {
    expect(readInstalledTypeScriptVersion(root)).toBeUndefined();
    fs.mkdirSync(path.join(root, "node_modules", "typescript"), { recursive: true });
    fs.writeFileSync(path.join(root, "node_modules", "typescript", "package.json"), "{ not json");
    expect(readInstalledTypeScriptVersion(root)).toBeUndefined();
    fs.writeFileSync(path.join(root, "node_modules", "typescript", "package.json"), '{ "name": "typescript" }');
    expect(readInstalledTypeScriptVersion(root)).toBeUndefined();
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

describe("loadProjectTypeScript", () => {
  test("is undefined when the project has no typescript", () => {
    expect(loadProjectTypeScript(root)).toBeUndefined();
  });

  test("resolves typescript from the project's own node_modules", () => {
    fs.mkdirSync(path.join(root, "node_modules"));
    fs.symlinkSync(REPO_TYPESCRIPT, path.join(root, "node_modules", "typescript"), "dir");
    expect(typeof loadProjectTypeScript(root)?.transpileModule).toBe("function");
  });
});

/** Two files whose only link back is an import used as a type: a cycle that exists only in types. */
const TYPE_ONLY_FILES: Readonly<Record<string, string>> = {
  "a.ts": 'import { B } from "./b.js";\nexport interface A { b: B }\n',
  "b.ts": 'import { makeA } from "./a.js";\nexport class B { a = makeA; }\n',
};

/** Installs a `typescript` stub that exports only its version, like typescript 7.0.2 (no compiler API). */
function installApiLessTypeScript(version: string, folder = root): void {
  write({
    [path.join(path.relative(root, folder), "node_modules/typescript/package.json")]: `{ "name": "typescript", "version": "${version}", "main": "index.js" }`,
    [path.join(path.relative(root, folder), "node_modules/typescript/index.js")]: `module.exports = { version: "${version}" };\n`,
  });
}

/** Installs `typescript` as a link to the repository's own typescript 6.x, whose `transpileModule` is real. */
function linkRealTypeScript(folder = root): void {
  fs.mkdirSync(path.join(folder, "node_modules"), { recursive: true });
  fs.symlinkSync(REPO_TYPESCRIPT, path.join(folder, "node_modules", "typescript"), "dir");
}

/** Installs a `@typescript/typescript6` stub that re-exports the repository's own typescript 6.x. */
function installCompatPackage(folder = root): void {
  const dir = path.join(folder, "node_modules", "@typescript", "typescript6");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), '{ "name": "@typescript/typescript6", "version": "6.0.2", "main": "index.js" }');
  fs.writeFileSync(path.join(dir, "index.js"), `module.exports = require(${JSON.stringify(REPO_TYPESCRIPT)});\n`);
}

/** Runs the filter on {@link TYPE_ONLY_FILES} with the default lookup in the project (no injected loader). */
function filterWithProjectLookup(): ReturnType<typeof dropTypeOnlyCycles> {
  const read = (node: string): CycleFile | undefined => {
    const file = path.join(root, node);
    return fs.existsSync(file) ? { path: file, content: fs.readFileSync(file, "utf-8") } : undefined;
  };
  return dropTypeOnlyCycles({
    cycles: CYCLE,
    projectRoot: root,
    fileOf: read,
    resolveTarget: (from, specifier) => {
      const target = path.relative(root, path.resolve(path.dirname(from.path), specifier.replace(/\.js$/, ".ts")));
      return read(target) === undefined ? undefined : target.split(path.sep).join("/");
    },
  });
}

describe("compiler lookup: typescript, then @typescript/typescript6", () => {
  test("typescript 7 (version only) with the compat package: the compat package filters and is named", () => {
    write(TYPE_ONLY_FILES);
    installApiLessTypeScript("7.0.2");
    installCompatPackage();
    expect(loadProjectCompiler(root)?.packageName).toBe("@typescript/typescript6");
    const result = filterWithProjectLookup();
    expect(result).toEqual({
      cycles: [],
      dropped: 1,
      skipped: false,
      compat: { packageName: "@typescript/typescript6", version: String(realTs.version) },
    });
  });

  test("typescript 7 (version only) alone: nothing is loaded, the cycle stays and the version is reported", () => {
    write(TYPE_ONLY_FILES);
    installApiLessTypeScript("7.0.2");
    expect(loadProjectCompiler(root)).toBeUndefined();
    expect(filterWithProjectLookup()).toEqual({ cycles: CYCLE, dropped: 0, skipped: true, unsupportedVersion: "7.0.2" });
  });

  test("typescript 6.0.3 alone: it filters and no compat package is named", () => {
    write(TYPE_ONLY_FILES);
    linkRealTypeScript();
    expect(loadProjectCompiler(root)?.packageName).toBe("typescript");
    const result = filterWithProjectLookup();
    expect(result).toEqual({ cycles: [], dropped: 1, skipped: false });
    expect(result.compat).toBeUndefined();
  });

  test("neither package: the filter is skipped exactly as before, without a version", () => {
    write(TYPE_ONLY_FILES);
    expect(loadProjectCompiler(root)).toBeUndefined();
    expect(filterWithProjectLookup()).toEqual({ cycles: CYCLE, dropped: 0, skipped: true });
  });

  test("both present: a typescript that provides transpileModule wins over the compat package", () => {
    write(TYPE_ONLY_FILES);
    linkRealTypeScript();
    installCompatPackage();
    expect(loadProjectCompiler(root)?.packageName).toBe("typescript");
    expect(filterWithProjectLookup().compat).toBeUndefined();
  });

  test("an unreadable typescript manifest is skipped without a version; the compat package still works", () => {
    write(TYPE_ONLY_FILES);
    write({ "node_modules/typescript/package.json": "{ not json", "node_modules/typescript/index.js": 'module.exports = { version: "7.0.2" };\n' });
    expect(loadProjectCompiler(root)).toBeUndefined();
    expect(filterWithProjectLookup()).toEqual({ cycles: CYCLE, dropped: 0, skipped: true });
    installCompatPackage();
    expect(loadProjectCompiler(root)?.packageName).toBe("@typescript/typescript6");
  });

  test("a compat package without the compiler API does not count", () => {
    write(TYPE_ONLY_FILES);
    installApiLessTypeScript("7.0.2");
    write({
      "node_modules/@typescript/typescript6/package.json": '{ "name": "@typescript/typescript6", "version": "6.0.2", "main": "index.js" }',
      "node_modules/@typescript/typescript6/index.js": "module.exports = {};\n",
    });
    expect(loadProjectCompiler(root)).toBeUndefined();
    expect(filterWithProjectLookup().unsupportedVersion).toBe("7.0.2");
  });

  test("the compat package is found in a parent folder's node_modules, like typescript", () => {
    installCompatPackage();
    const nested = path.join(root, "packages", "app");
    fs.mkdirSync(nested, { recursive: true });
    expect(loadProjectCompiler(nested)?.packageName).toBe("@typescript/typescript6");
    expect(typeof loadProjectTypeScript(nested)?.transpileModule).toBe("function");
  });

  test("a project without either package never borrows the compiler of Muraqib itself", () => {
    expect(loadProjectCompiler(root)).toBeUndefined();
  });
});
