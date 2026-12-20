import fs from "node:fs";
import path from "node:path";
import { isEsModuleFile } from "../../utils/module-kind.js";
import { readCompilerOptions } from "./tsconfig-parser.js";

/** Values of `compilerOptions.module` under which a TypeScript file in a package that is not `"type": "module"` compiles to CommonJS. */
const COMMONJS_MODULE_SETTINGS: ReadonlySet<string> = new Set(["commonjs", "node16", "nodenext"]);

/** Folder to the lower-cased `compilerOptions.module` of the nearest `tsconfig.json` at or above it (`""` when it sets none), shared by one audit. */
export type TsModuleCache = Map<string, string | undefined>;

/** `compilerOptions.module` of the nearest `tsconfig.json` (own folder first, then each parent up to `root`), lower-cased; `undefined` when none is found or readable. */
function nearestTsModule(file: string, root: string, cache: TsModuleCache): string | undefined {
  const visited: string[] = [];
  let dir = path.dirname(file);
  let found: string | undefined;
  for (;;) {
    if (cache.has(dir)) {
      found = cache.get(dir);
      break;
    }
    visited.push(dir);
    const configPath = path.join(dir, "tsconfig.json");
    if (fs.existsSync(configPath)) {
      try {
        const setting = readCompilerOptions(configPath)?.["module"];
        found = typeof setting === "string" ? setting.toLowerCase() : undefined;
      } catch {
        found = undefined;
      }
      break;
    }
    const parent = path.dirname(dir);
    if (dir === root || parent === dir) break;
    dir = parent;
  }
  for (const folder of visited) cache.set(folder, found);
  return found;
}

/**
 * Whether a TypeScript file is compiled to CommonJS, where `require()` is the project's own module system: a `.cts` file
 * always is; a `.ts` or `.tsx` file is when its package is not `"type": "module"` and the nearest `tsconfig.json` sets
 * `module` to `commonjs`, `node16` or `nodenext`. A project with no tsconfig or no `module` setting is not decided here,
 * so `require()` stays reported there.
 *
 * @param file - Absolute path of the source file
 * @param root - Project root; the search for `package.json` and `tsconfig.json` stops there
 * @param packageTypeCache - Folder to "its package.json declares an ES module" answers, shared by the files of one audit
 * @param tsModuleCache - Folder to nearest `compilerOptions.module` answers, shared by the files of one audit
 * @returns `true` when the file compiles to CommonJS
 */
export function isCommonJsTypeScriptFile(file: string, root: string, packageTypeCache: Map<string, boolean>, tsModuleCache: TsModuleCache): boolean {
  const extension = path.extname(file).toLowerCase();
  if (extension === ".cts") return true;
  if (extension !== ".ts" && extension !== ".tsx") return false;
  if (isEsModuleFile(file, root, packageTypeCache)) return false;
  return COMMONJS_MODULE_SETTINGS.has(nearestTsModule(file, root, tsModuleCache) ?? "");
}
