import { existsSync, realpathSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { SKIPPED_DIR_NAMES } from "../shared/constants.js";
import { outsideProjectCheck, readDirEntries } from "../shared/fs-safe.js";
import { toPosix } from "../shared/paths.js";
import { isNonProductionPath } from "./non-production-path.js";

/** The file that makes a folder an app. */
const MANIFEST = "package.json";

/** How {@link findApps} names the project root. */
export const ROOT_APP = ".";

/** How many folder levels below the root are searched: `backend` is one, `apps/web` is two. */
const APP_SEARCH_DEPTH = 2;

/** Installed PHP or Go packages, which may ship a `package.json` of their own. */
const VENDOR_DIR = "vendor";

/**
 * Whether `file` is a regular file, or a link to one, that really lives inside the project.
 *
 * @param file - Path to test
 * @param isOutside - What `outsideProjectCheck` returned for the project
 * @returns False for a missing file, a folder, a broken link and a link that leaves the project
 */
export function isFileInside(file: string, isOutside: (file: string) => boolean): boolean {
  try {
    return statSync(file).isFile() && !isOutside(file);
  } catch {
    return false;
  }
}

/**
 * Whether a folder can hold an app of the project. Dependencies, build output, hidden folders, tests, examples and
 * documentation cannot. The manifest path is tested, not the folder: `isNonProductionPath` only matches a folder
 * name that is followed by `/`.
 */
function canHoldApp(name: string, relativeDir: string): boolean {
  return !name.startsWith(".") && name !== VENDOR_DIR && !SKIPPED_DIR_NAMES.has(name) && !isNonProductionPath(`${relativeDir}/${MANIFEST}`);
}

/**
 * The real folders of packages, each once: a workspace can be a link to another folder of the project, and its files
 * must not be reported under both names.
 *
 * @param projectRoot - Project root folder
 * @param packages - Folders relative to the root
 * @returns Sorted folders relative to the root, without the root itself and without folders outside it
 */
export function realPackageFolders(projectRoot: string, packages: readonly string[]): string[] {
  if (packages.length === 0) return [];
  const realRoot = realpathSync(projectRoot);
  const folders = packages.flatMap((folder) => {
    try {
      return toPosix(relative(realRoot, realpathSync(join(projectRoot, folder))));
    } catch {
      return [];
    }
  });
  return [...new Set(folders)].filter((folder) => folder !== "" && !folder.startsWith("..")).sort();
}

/**
 * Finds the apps of a project: every folder that holds a `package.json`, from the root down to two levels
 * (`backend`, `apps/web`). Only names are looked at, so a folder with an invalid `package.json` is still returned.
 * Linked folders are not followed, and a nested `package.json` that links outside the project does not count.
 *
 * @param projectRoot - Project root folder
 * @returns Sorted folder paths relative to the root with `/` separators; the root itself is `"."`. Empty when the
 * project has no `package.json` or the folder cannot be read
 */
export function findApps(projectRoot: string): string[] {
  const isOutside = outsideProjectCheck(projectRoot);
  const nestedApps = (parent: string, depth: number): string[] => {
    if (depth > APP_SEARCH_DEPTH) return [];
    return readDirEntries(join(projectRoot, parent)).flatMap((entry) => {
      const dir = parent === "" ? entry.name : `${parent}/${entry.name}`;
      if (!entry.isDirectory() || !canHoldApp(entry.name, dir)) return [];
      const nested = nestedApps(dir, depth + 1);
      return isFileInside(join(projectRoot, dir, MANIFEST), isOutside) ? [dir, ...nested] : nested;
    });
  };
  const root = existsSync(join(projectRoot, MANIFEST)) ? [ROOT_APP] : [];
  return [...root, ...nestedApps("", 1).sort()];
}
