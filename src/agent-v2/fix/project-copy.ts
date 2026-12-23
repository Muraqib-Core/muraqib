import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isWithinRoot, toPosix } from "../../shared/paths.js";
import type { FileEdit } from "./types.js";

/** Folders never copied: dependencies, VCS data and build output are irrelevant to an audit of source. */
const SKIPPED_DIRS: ReadonlySet<string> = new Set(["node_modules", ".git", "dist", "coverage", ".muraqib-agent"]);

/** Name prefix of every temp copy made by {@link copyProject}; the rest of the name is random. */
export const COPY_FOLDER_PREFIX = "muraqib-agent-copy-";

/**
 * Copies a project into a fresh temp folder (skipping heavy folders). Remove it with {@link removeCopy}.
 *
 * No link in the copy leads outside it: a symlink whose target is inside the project is recreated as a relative
 * link to the same place in the copy; a broken one, or one that points outside the project (or into a skipped
 * folder), is left out, and so is every link on a machine that cannot create symlinks. A symlinked project root
 * is followed.
 */
export function copyProject(projectRoot: string): string {
  const source = realpathSync(projectRoot);
  const root = mkdtempSync(join(tmpdir(), COPY_FOLDER_PREFIX));
  const links: string[] = [];
  cpSync(source, root, {
    recursive: true,
    filter: (entry) => {
      if (entry === source) return true;
      if (SKIPPED_DIRS.has(basename(entry))) return false;
      if (!lstatSync(entry).isSymbolicLink()) return true;
      links.push(entry);
      return false;
    },
  });
  for (const link of links) recreateLink(source, root, link);
  return root;
}

/** Recreates one project symlink inside the copy, or leaves it out (see {@link copyProject}). */
function recreateLink(source: string, copy: string, link: string): void {
  try {
    const target = realpathSync(link);
    if (!isWithinRoot(source, target)) return;
    const inside = relative(source, target);
    if (inside.split(sep).some((part) => SKIPPED_DIRS.has(part))) return;
    const place = join(copy, relative(source, link));
    const path = relative(dirname(place), join(copy, inside)) || ".";
    symlinkSync(path, place, statSync(target).isDirectory() ? "dir" : "file");
  } catch {
    // Broken or looping link, or no permission to create symlinks: the copy goes without it.
  }
}

/** Retries for a folder another process still holds (Windows answers `EBUSY` while a killed process exits). */
const REMOVE_RETRIES = 10;
const REMOVE_RETRY_DELAY_MS = 200;

/** Deletes a temporary project copy made by {@link copyProject}; missing folders are ignored and busy ones are retried. */
export function removeCopy(root: string): void {
  rmSync(root, { recursive: true, force: true, maxRetries: REMOVE_RETRIES, retryDelay: REMOVE_RETRY_DELAY_MS });
}

/** The absolute target of a project-relative path; throws when it is not strictly inside the root (lexically). */
function lexicalTarget(root: string, file: string): string {
  if (isAbsolute(file)) throw new Error(`Edit path must be relative: ${file}`);
  const target = resolve(root, file);
  const rel = relative(resolve(root), target);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new Error(`Edit path escapes the project: ${file}`);
  return target;
}

/** Whether the path itself is a symlink (dangling ones included); false when it does not exist. */
function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Why a project-relative path must not be read or edited: some component below the root is a symbolic link, so
 * the file actually reached can be anywhere. The root itself may be a link.
 *
 * @param root - Project folder
 * @param file - Project-relative path
 * @returns The reason, for a person to read, or `undefined` when no component is a link (a path that is absolute or
 * escapes the root is not judged here: {@link resolveInside} throws for it)
 */
export function linkRefusal(root: string, file: string): string | undefined {
  let target: string;
  try {
    target = lexicalTarget(root, file);
  } catch {
    return undefined;
  }
  let current = resolve(root);
  for (const part of relative(current, target).split(sep)) {
    current = join(current, part);
    if (isLink(current)) {
      const link = toPosix(relative(resolve(root), current));
      return `${link} is a symbolic link, and Muraqib does not read or edit through links: fix the file it points to by hand`;
    }
  }
  return undefined;
}

/** Resolves a project-relative path and refuses anything that escapes the root or goes through a symbolic link. */
export function resolveInside(root: string, file: string): string {
  const refusal = linkRefusal(root, file);
  if (refusal !== undefined) throw new Error(refusal);
  return lexicalTarget(root, file);
}

/** Writes the edits under `root`, creating folders as needed. Every path is checked before anything is written. */
export function applyEdits(root: string, edits: readonly FileEdit[]): void {
  const targets = edits.map((edit) => ({ target: resolveInside(root, edit.file), content: edit.content }));
  for (const { target, content } of targets) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf-8");
  }
}

/** File content or undefined when it does not exist. Throws for a path {@link resolveInside} refuses. */
export function readIfExists(root: string, file: string): string | undefined {
  const target = resolveInside(root, file);
  return existsSync(target) ? readFileSync(target, "utf-8") : undefined;
}
