import fs from "node:fs";
import { isWithinRoot } from "./paths.js";
import { stripBom } from "./json-text.js";

/**
 * Lists a directory with entry types; an unreadable or missing directory counts as empty so one
 * bad folder never aborts a whole audit.
 *
 * @param dir - Directory to list
 * @returns The directory entries, or an empty array when it cannot be read
 */
export function readDirEntries(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/**
 * Reads and parses a JSON file without throwing.
 *
 * @param file - Path of the JSON file
 * @returns The parsed value, or undefined when the file is missing, unreadable or not valid JSON
 */
export function readJsonFile(file: string): unknown {
  try {
    return JSON.parse(stripBom(fs.readFileSync(file, "utf-8")));
  } catch {
    return undefined;
  }
}

/**
 * A test for files that are reached through a link and really live outside the project.
 *
 * @param projectRoot - Project folder (may itself be a symlink)
 * @returns A predicate: true when the file's real path is outside the real project root; false when either path
 * cannot be resolved (a broken link is then reported as unreadable by whoever reads it)
 */
export function outsideProjectCheck(projectRoot: string): (file: string) => boolean {
  let realRoot: string | undefined;
  return (file) => {
    try {
      realRoot ??= fs.realpathSync(projectRoot);
      return !isWithinRoot(realRoot, fs.realpathSync(file));
    } catch {
      return false;
    }
  };
}
