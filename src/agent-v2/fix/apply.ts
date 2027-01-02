import { execFileSync } from "node:child_process";
import { commandEnv } from "./command-check.js";
import path from "node:path";
import { NO_FSMONITOR, NO_HOOKS } from "../../utils/git-safety.js";
import { programPath } from "../../utils/package-manager-command.js";

/** Every call disables hooks too: `switch` runs `post-checkout`, and `status` can run `post-index-change`. */
function git(cwd: string, args: string[]): string {
  // Git can run the repository's own hooks, so it gets the same stripped environment as the other commands.
  return execFileSync(programPath("git"), [...NO_FSMONITOR, ...NO_HOOKS, ...args], { cwd, env: commandEnv(), encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
}

/** Name older versions of `fix` wrote into the project folder; a leftover of it must not block `--apply`. */
export const LEGACY_PATCH_NAME = "muraqib-agent.patch";

/**
 * The project-relative, `/`-separated path of an output file when it lies inside the project, else `undefined`.
 * Git always prints `/` paths, also on Windows, so both sides are compared in that form.
 *
 * @param projectRoot - Project root
 * @param file - The output file (absolute, or relative to `projectRoot`)
 * @param pathApi - Path flavour; tests pass `path.win32` to check Windows paths on any system
 */
export function insideProject(projectRoot: string, file: string, pathApi: Pick<typeof path, "resolve" | "relative" | "isAbsolute" | "sep"> = path): string | undefined {
  const relative = pathApi.relative(pathApi.resolve(projectRoot), pathApi.resolve(projectRoot, file));
  if (relative === "" || relative.startsWith("..") || pathApi.isAbsolute(relative)) return undefined;
  return relative.split(pathApi.sep).join("/");
}

/** Paths of the changes `git status` reports; `-z` keeps odd file names unquoted. Each entry is the two status letters and the path. */
function changedEntries(projectRoot: string): string[] {
  return git(projectRoot, ["status", "--porcelain", "-z"]).split("\0").filter((entry) => entry !== "");
}

/** The branch the project is on, or `undefined` when git cannot say. */
export function currentBranch(projectRoot: string): string | undefined {
  try {
    return git(projectRoot, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  } catch {
    return undefined;
  }
}

/** Outcome of {@link createFixBranch}: the new branch and the one left behind, or why apply mode cannot start. */
export type BranchResult = { ok: true; branch: string; previous: string } | { ok: false; reason: string };

/** The changes that really are the user's: the agent's own output file is not one of them. */
function foreignChanges(projectRoot: string, ownFiles: readonly string[]): string[] {
  const own = new Set([LEGACY_PATCH_NAME, ...ownFiles]);
  return changedEntries(projectRoot).filter((entry) => !(entry.startsWith("?? ") && own.has(entry.slice(3))));
}

function dirtyReason(changes: readonly string[]): string {
  const shown = changes.slice(0, 3).map((entry) => entry.slice(3));
  const more = changes.length > shown.length ? `, +${changes.length - shown.length} more` : "";
  return `the working tree has uncommitted changes (${shown.join(", ")}${more}); commit or stash them first (nothing was changed)`;
}

/**
 * Why apply mode cannot start in this project, or `undefined` when it can: it needs a git repository with a clean
 * working tree. Only reads (`git rev-parse`, `git status`); nothing is changed. Lets a caller refuse before any slow work.
 *
 * @param projectRoot - Project root
 * @param ownFiles - Project-relative `/` paths of files the agent wrote itself (see {@link insideProject})
 */
export function applyBlocker(projectRoot: string, ownFiles: readonly string[] = []): string | undefined {
  try {
    git(projectRoot, ["rev-parse", "--is-inside-work-tree"]);
  } catch {
    return "apply mode needs a git repository (nothing was changed)";
  }
  try {
    const changes = foreignChanges(projectRoot, ownFiles);
    return changes.length > 0 ? dirtyReason(changes) : undefined;
  } catch (error) {
    return `could not read the git status: ${error instanceof Error ? error.message.split("\n")[0] ?? "git error" : "git error"}`;
  }
}

/**
 * Apply mode safety: needs a git repository with a clean working tree, then switches to a new
 * branch `agent/fix-<timestamp>` so every change can be reviewed or thrown away with the branch.
 * The agent's own output file (`muraqib-agent.patch` from older versions, or `ownFiles`) never counts as a change.
 *
 * @param projectRoot - Project root
 * @param now - Clock for the branch name
 * @param ownFiles - Project-relative `/` paths of files the agent wrote itself (see {@link insideProject})
 */
export function createFixBranch(projectRoot: string, now: Date = new Date(), ownFiles: readonly string[] = []): BranchResult {
  const blocker = applyBlocker(projectRoot, ownFiles);
  if (blocker !== undefined) return { ok: false, reason: blocker };
  try {
    const previous = git(projectRoot, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
    const stamp = now.toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const branch = `agent/fix-${stamp}`;
    git(projectRoot, ["switch", "-c", branch]);
    return { ok: true, branch, previous };
  } catch (error) {
    return { ok: false, reason: `could not create a branch: ${error instanceof Error ? error.message.split("\n")[0] ?? "git error" : "git error"}` };
  }
}
