import fs from "node:fs";
import path from "node:path";
import { extensionOf } from "./rule-extensions.js";

/**
 * Whether a file is CommonJS by its extension or its package: a `.cjs` file always is, a `.js` file is when the nearest
 * `package.json` (its own folder first, then each parent up to the project root) does not say `"type": "module"`.
 * `.mjs`, `.ts` and every other extension are not, so `require()` stays reported there.
 *
 * @param file - Absolute path of the source file
 * @param root - Project root; the search for a `package.json` stops there
 * @param typeCache - Folder to "its package.json declares an ES module" answers, shared by the files of one audit
 * @returns `true` when `require()` is the file's native module system
 */
export function isCommonJsFile(file: string, root: string, typeCache: Map<string, boolean>): boolean {
  const extension = path.extname(file).toLowerCase();
  if (extension === ".cjs") return true;
  if (extension !== ".js") return false;
  return !nearestPackageIsModule(file, root, typeCache);
}

/**
 * Whether a file is evaluated as an ES module, so CommonJS globals such as `__dirname` do not exist in it: `.mjs` and
 * `.mts` always are, `.cjs` and `.cts` never are, and every other extension is when its nearest `package.json` says
 * `"type": "module"`. A project with no `package.json` or no `type` field is not an ES module project.
 *
 * @param file - Absolute path of the source file
 * @param root - Project root; the search for a `package.json` stops there
 * @param typeCache - Folder to "its package.json declares an ES module" answers, shared by the files of one audit
 * @returns `true` when the file is an ES module
 */
export function isEsModuleFile(file: string, root: string, typeCache: Map<string, boolean>): boolean {
  const extension = path.extname(file).toLowerCase();
  if (extension === ".mjs" || extension === ".mts") return true;
  if (extension === ".cjs" || extension === ".cts") return false;
  return nearestPackageIsModule(file, root, typeCache);
}

/** Whether the nearest `package.json` (own folder first, then each parent up to `root`) says `"type": "module"`. */
function nearestPackageIsModule(file: string, root: string, typeCache: Map<string, boolean>): boolean {
  const visited: string[] = [];
  let dir = path.dirname(file);
  let isModule = false;
  for (;;) {
    const cached = typeCache.get(dir);
    if (cached !== undefined) {
      isModule = cached;
      break;
    }
    visited.push(dir);
    const manifest = readTextFile(path.join(dir, "package.json"));
    if (manifest !== undefined) {
      isModule = declaresEsModule(manifest);
      break;
    }
    const parent = path.dirname(dir);
    if (dir === root || parent === dir) break;
    dir = parent;
  }
  for (const folder of visited) typeCache.set(folder, isModule);
  return isModule;
}

/** Whether the text of a `package.json` has `"type": "module"`; an unreadable manifest does not. */
function declaresEsModule(manifest: string): boolean {
  try {
    const parsed: unknown = JSON.parse(manifest);
    return typeof parsed === "object" && parsed !== null && (parsed as Record<string, unknown>)["type"] === "module";
  } catch {
    return false;
  }
}

function readTextFile(filePath: string): string | undefined {
  try {
    return fs.readFileSync(filePath, "utf-8");
  } catch {
    return undefined;
  }
}

/** Extensions of plain JavaScript, where TypeScript syntax and the TypeScript-only rules do not apply. */
const JAVASCRIPT_FAMILY: ReadonlySet<string> = new Set(["js", "mjs", "cjs"]);

/**
 * Whether a path is plain JavaScript: `.js`, `.mjs` or `.cjs`.
 *
 * @param file - Project-relative or absolute path (either separator)
 * @returns `false` for `.jsx`, `.ts` and every other extension
 */
export function isJavaScriptFamily(file: string): boolean {
  return JAVASCRIPT_FAMILY.has(extensionOf(file));
}

/**
 * Whether `await` may be written at the top level of a file. In plain JavaScript that is only so in an ES module
 * (`.mjs`, or `.js` whose nearest `package.json` says `"type": "module"`): in CommonJS it is a syntax error. Every
 * other extension keeps the old answer (`true`), so TypeScript and JSX files are judged as before.
 *
 * @param file - Absolute path of the source file
 * @param root - Project root; the search for a `package.json` stops there
 * @param typeCache - Folder to "its package.json declares an ES module" answers, shared by the files of one audit
 * @returns `false` for a CommonJS `.js` or `.cjs` file
 */
export function topLevelAwaitAllowed(file: string, root: string, typeCache: Map<string, boolean>): boolean {
  return !isJavaScriptFamily(file) || !isCommonJsFile(file, root, typeCache);
}
