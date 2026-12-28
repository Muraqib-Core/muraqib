import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { NO_DIFF_PROGRAMS } from "../../utils/git-safety.js";
import { containsSecret } from "../explain/redact.js";
import { readIfExists, resolveInside } from "./project-copy.js";
import { programPath } from "../../utils/package-manager-command.js";

/**
 * Unified diff (git format, apply with `git apply`) between two project folders, restricted to
 * the given files. Uses `git diff --no-index`, so no diff library is needed.
 * Returns "" when nothing differs or git is unavailable.
 *
 * @param originalRoot - Project folder before the change
 * @param modifiedRoot - Project folder after the change
 * @param files - Project-relative files to compare
 * @param contextLines - Lines of context around each change; git's default (3) when omitted
 */
export function makePatch(originalRoot: string, modifiedRoot: string, files: readonly string[], contextLines?: number): string {
  const stage = mkdtempSync(join(tmpdir(), "muraqib-agent-patch-"));
  try {
    for (const file of [...files].sort()) {
      for (const [side, root] of [["a", originalRoot], ["b", modifiedRoot]] as const) {
        const content = readIfExists(root, file);
        if (content === undefined) continue;
        const target = resolveInside(join(stage, side), file);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content, "utf-8");
      }
    }
    mkdirSync(join(stage, "a"), { recursive: true });
    mkdirSync(join(stage, "b"), { recursive: true });
    return runDiff(stage, contextLines);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

/**
 * Runs `git diff --no-index` on the staged folders. `core.autocrlf=false` is forced: with the Git for
 * Windows default (`true`) git would drop the CR of CRLF lines from the diff, and the patch would then
 * not apply to the real CRLF files.
 */
function runDiff(cwd: string, contextLines?: number): string {
  const context = contextLines === undefined ? [] : [`-U${Math.max(0, Math.floor(contextLines))}`];
  try {
    return execFileSync(programPath("git"), ["-c", "core.autocrlf=false", "diff", "--no-index", ...NO_DIFF_PROGRAMS, "--no-color", "--no-prefix", ...context, "a", "b"], {
      cwd,
      encoding: "utf-8",
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch (error) {
    // `git diff --no-index` exits 1 when the folders differ; the diff is on stdout.
    const out = (error as { status?: unknown; stdout?: unknown }).stdout;
    if ((error as { status?: unknown }).status === 1 && typeof out === "string") return out;
    return "";
  }
}

/** Context sizes tried, widest first: a hunk needs at least one context line for a plain `git apply`. */
const CONTEXT_SIZES: readonly number[] = [3, 2, 1];

/** A patch that never contains a secret value, plus the files that had to be left out to keep it so. */
export interface SafePatch {
  patch: string;
  /** Project-relative files whose changed lines themselves hold a secret, so no diff of them is safe to write. */
  omitted: string[];
}

/**
 * Like {@link makePatch}, but a secret value never ends up in the text. A fix that edits a line near a hardcoded secret
 * would otherwise copy that secret into the patch as an unchanged context line. Each file is diffed on its own with
 * 3, then 2, then 1 lines of context and the first diff without a secret is kept; a file whose own changed lines hold a
 * secret is left out and listed in `omitted` (apply mode still handles it, with a redacted preview).
 *
 * @param originalRoot - Project folder before the change
 * @param modifiedRoot - Project folder after the change
 * @param files - Project-relative files to compare
 */
export function makeSafePatch(originalRoot: string, modifiedRoot: string, files: readonly string[]): SafePatch {
  const parts: string[] = [];
  const omitted: string[] = [];
  for (const file of [...files].sort()) {
    const safe = CONTEXT_SIZES.map((size) => makePatch(originalRoot, modifiedRoot, [file], size)).find((diff) => !containsSecret(diff));
    if (safe === undefined) omitted.push(file);
    else parts.push(safe);
  }
  return { patch: parts.join(""), omitted };
}
