import fs from "node:fs";
import path from "node:path";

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
  return !isModule;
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
