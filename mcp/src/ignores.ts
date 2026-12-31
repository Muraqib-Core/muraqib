/**
 * The ignore comments of a folder. The published core only lets an audit disregard `.muraqibignore` and the secret
 * comment, so a new `muraqib-ignore-security` (or `-env`, `-react`, `-dead`) has to be noticed here.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const MARKER = /muraqib-(?:ignore(?:-[a-z]+)?|unreachable)\b/;
const SKIPPED_FOLDERS = new Set(["node_modules", ".git", "dist", "build", "coverage"]);
const MAX_BYTES = 1024 * 1024;
const MAX_LINE = 2000;
const MAX_FILES = 20_000;

/** One line that carries an ignore comment. `key` stays in memory: the line may hold a secret. */
export interface IgnoreComment {
  key: string;
  file: string;
  line: number;
  marker: string;
}

export interface IgnoreState {
  comments: IgnoreComment[];
  /** Text of the root `.muraqibignore`, empty without one. */
  ignoreFile: string;
  /** True when the folder has more files than were read. */
  incomplete: boolean;
}

/**
 * The text of a file Muraqib would analyse, or undefined when it would skip it (too large, minified, binary).
 *
 * @param path - File to read
 * @returns Its text
 */
export function readAnalysable(path: string): string | undefined {
  try {
    if (statSync(path).size > MAX_BYTES) return undefined;
    const text = readFileSync(path, "utf8");
    return text.includes("\u0000") || text.split("\n").some((l) => l.length > MAX_LINE) ? undefined : text;
  } catch {
    return undefined;
  }
}

/**
 * Reads every ignore comment under a folder. Links are not followed.
 *
 * @param folder - Real path of the audited folder
 * @returns The comments and the ignore file
 */
export function readIgnores(folder: string): IgnoreState {
  const comments: IgnoreComment[] = [];
  const pending = [folder];
  let files = 0;
  for (let dir = pending.pop(); dir !== undefined && files <= MAX_FILES; dir = pending.pop()) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_FOLDERS.has(entry.name)) pending.push(path);
      } else if (entry.isFile() && ++files <= MAX_FILES) {
        const file = relative(folder, path).split(sep).join("/");
        for (const [index, text] of (readAnalysable(path) ?? "").split("\n").entries()) {
          const marker = MARKER.exec(text)?.[0];
          if (marker !== undefined) comments.push({ key: `${file}\u0000${text.trim()}`, file, line: index + 1, marker });
        }
      }
    }
  }
  return { comments, ignoreFile: readAnalysable(join(folder, ".muraqibignore")) ?? "", incomplete: files > MAX_FILES };
}
