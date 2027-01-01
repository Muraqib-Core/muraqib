/**
 * Git protection helpers for environment file scanning.
 * Extracted to reduce config-guard.ts bundle size.
 */

import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
import { NO_FSMONITOR } from "../../utils/git-safety.js";
import { programPath } from "../../utils/package-manager-command.js";

/**
 * Run git, with the repository's `core.fsmonitor` program disabled.
 *
 * @param args - Args
 * @param cwd - Cwd
 * @param input - Text for its standard input
 * @returns Run git result
 */
export function runGit(args: string[], cwd: string, input?: string): { status: number | null; stdout: string } {
  const result = spawnSync(programPath("git"), [...NO_FSMONITOR, ...args], {
    cwd,
    encoding: "utf8",
    ...(input === undefined ? {} : { input }),
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  return { status: result.error ? null : result.status, stdout: result.stdout ?? "" };
}

/**
 * Glob to reg exp.
 *
 * @param glob - Glob
 * @returns Glob to reg exp result
 */
export function globToRegExp(glob: string): RegExp {
  let source = "";
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i] ?? "";
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          source += "(?:.*/)?";
          i += 2;
        } else {
          source += ".*";
          i += 1;
        }
      } else {
        source += "[^/]*";
      }
    } else if (ch === "?") {
      source += "[^/]";
    } else {
      source += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${source}$`);
}

/**
 * Is ignored by gitignore file.
 *
 * @param _root - _root
 * @param relativePath - Relative path
 * @param gitignorePath - Gitignore path
 * @returns Is ignored by gitignore file result
 */
export function isIgnoredByGitignoreFile(_root: string, relativePath: string, gitignorePath: string): boolean {
  return gitignoreVerdict(relativePath, gitignorePath) ?? false;
}

/** What one `.gitignore` says about a path relative to its folder: ignored, re-included (`!`), or nothing (undefined). */
function gitignoreVerdict(relativePath: string, gitignorePath: string): boolean | undefined {
  let content: string;
  try {
    content = fs.readFileSync(gitignorePath, "utf-8");
  } catch {
    return undefined;
  }

  let ignored: boolean | undefined;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;

    const negated = line.startsWith("!");
    let pattern = (negated ? line.slice(1) : line).replace(/\/+$/, "");
    const anchored = pattern.includes("/");
    pattern = pattern.replace(/^\/+/, "");
    if (pattern === "") continue;

    const subject = anchored ? relativePath : path.posix.basename(relativePath);
    if (globToRegExp(pattern).test(subject)) {
      ignored = !negated;
    }
  }
  return ignored;
}

/** Without git: the `.gitignore` files from the file's folder up to the root, where the nearest one that names the file decides. */
function isIgnoredByNearestGitignore(root: string, relativePath: string): boolean {
  for (let dir = path.posix.dirname(relativePath); ; dir = path.posix.dirname(dir)) {
    const verdict = gitignoreVerdict(path.posix.relative(dir, relativePath), path.join(root, dir, ".gitignore"));
    if (verdict !== undefined) return verdict;
    if (dir === "." || dir === "/" || dir.startsWith("..")) return false;
  }
}

/**
 * Is git ignored.
 *
 * @param root - Root
 * @param relativePath - Relative path
 * @returns Is git ignored result
 */
export function isGitIgnored(root: string, relativePath: string): boolean {
  const { status } = runGit(["check-ignore", "-q", "--no-index", "--", relativePath], root);
  if (status === 0) return true;
  if (status === 1) return false;
  return isIgnoredByNearestGitignore(root, relativePath);
}

/**
 * Which files git ignores, asked with one git process however many there are.
 *
 * @param root - Project root
 * @param files - Paths relative to the root
 * @returns The ignored ones
 */
export function gitIgnoredFiles(root: string, files: readonly string[]): Set<string> {
  if (files.length === 0) return new Set();
  const { status, stdout } = runGit(["check-ignore", "-z", "--no-index", "--stdin"], root, files.map((file) => `${file}\0`).join(""));
  if (status === 0 || status === 1) return new Set(stdout.split("\0").filter((file) => file !== ""));
  return new Set(files.filter((file) => isIgnoredByNearestGitignore(root, file)));
}

/**
 * Tracked env files.
 *
 * @param root - Root
 * @param envFilePattern - Env file pattern
 * @param envTemplatePattern - Env template pattern
 * @returns Tracked env files result
 */
export function trackedEnvFiles(root: string, envFilePattern: RegExp, envTemplatePattern: RegExp): string[] {
  const { status, stdout } = runGit(["ls-files", "-z"], root);
  if (status !== 0) return [];
  return stdout
    .split("\0")
    .filter((file: string) => file !== "")
    .filter((file: string) => {
      const base = path.posix.basename(file);
      return envFilePattern.test(base) && !envTemplatePattern.test(base);
    });
}
