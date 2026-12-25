import fs from "node:fs";
import path from "node:path";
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

const MAX_LINK_HOPS = 40;

/**
 * Where a write to `file` would really land: every symbolic link on the way is followed, also a link whose target does
 * not exist yet (writing through it creates the file there).
 */
function writeDestination(file: string, hops = 0): string {
  try {
    return fs.realpathSync(file);
  } catch {
    // Not there yet, or a dangling link: resolve it piece by piece below.
  }
  if (hops > MAX_LINK_HOPS) throw new Error(`Too many symbolic links: ${file}`);
  const parent = path.dirname(file);
  let link: string | undefined;
  try {
    link = fs.lstatSync(file).isSymbolicLink() ? fs.readlinkSync(file) : undefined;
  } catch {
    link = undefined;
  }
  if (link !== undefined) return writeDestination(path.resolve(writeDestination(parent, hops + 1), link), hops + 1);
  return parent === file ? file : path.join(writeDestination(parent, hops), path.basename(file));
}

/**
 * Refuses a write that enters the project and leaves it again through a symbolic link: an audited repository can ship
 * such a link to make Muraqib overwrite a file elsewhere on the machine. A path the user chose outside the project, and
 * a link that stays inside it, are allowed.
 *
 * @param projectRoot - Audited project (or repository) folder; may itself be reached through a link
 * @param file - Path about to be written or deleted; relative paths are resolved against the current directory
 * @throws When the path goes through the project to a place outside it, or its links loop
 */
export function assertWriteStaysInside(projectRoot: string, file: string): void {
  const root = writeDestination(path.resolve(projectRoot));
  const target = path.resolve(file);
  for (let current = target; ; current = path.dirname(current)) {
    if (isWithinRoot(root, writeDestination(current))) break;
    if (path.dirname(current) === current) return;
  }
  if (!isWithinRoot(root, writeDestination(target))) {
    throw new Error(`Not written: ${target} is a symbolic link (or is inside one) that leads outside the project`);
  }
}

/**
 * `writeFileSync` for a path that may lie in the audited project.
 *
 * @throws When {@link assertWriteStaysInside} refuses the path
 */
export function writeProjectFile(projectRoot: string, file: string, content: string | Buffer): void {
  assertWriteStaysInside(projectRoot, file);
  fs.writeFileSync(file, content);
}
