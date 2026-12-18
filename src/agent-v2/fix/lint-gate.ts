import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { linkNodeModules, runCommand, safeOutput, type CommandRun } from "./command-check.js";
import { applyEdits, copyProject, removeCopy } from "./project-copy.js";
import type { ProposedFix } from "./types.js";

/** The command the gate runs: the project's own lint script. */
export const LINT_COMMAND = "npm run lint";

/**
 * The lint command of a project, or `undefined` when its `package.json` has no `lint` script (then the gate does not run
 * and the report says nothing about lint). The script is the project's own: it is run exactly as `npm run lint`.
 *
 * @param projectRoot - Project folder
 * @returns `npm run lint` or `undefined`
 */
export function lintCommandFor(projectRoot: string): string | undefined {
  const manifest = join(projectRoot, "package.json");
  if (!existsSync(manifest)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(manifest, "utf-8").replace(/^\uFEFF/, "")) as { scripts?: { lint?: unknown } };
    const script = parsed.scripts?.lint;
    return typeof script === "string" && script.trim() !== "" ? LINT_COMMAND : undefined;
  } catch {
    return undefined;
  }
}

/**
 * How many problems a lint run reported, read from the summary line of the tool: ESLint (`✖ 12 problems (10 errors, 2
 * warnings)`) and Biome (`Found 3 errors.`). A run that exits 0 with no summary has none. A failing run whose output has
 * no summary we know has an unknown count.
 *
 * @param run - The finished run
 * @returns The count, or `undefined` when it cannot be read
 */
export function lintProblems(run: Pick<CommandRun, "ok" | "output">): number | undefined {
  const text = run.output;
  const eslint = [...text.matchAll(/(\d+)\s+problems?\b/g)].at(-1);
  if (eslint?.[1] !== undefined) return Number(eslint[1]);
  const found = [...text.matchAll(/Found\s+(\d+)\s+(?:errors?|warnings?)/g)];
  if (found.length > 0) return found.reduce((sum, m) => sum + Number(m[1]), 0);
  return run.ok ? 0 : undefined;
}

/** Verdict of {@link LintGate.check}. */
export type LintOutcome = { ok: true; note?: string } | { ok: false; reason: string; output: string };

/**
 * Runs the project's `npm run lint` on a copy before and after a fix and rejects a fix that makes it worse: more
 * reported problems, or a lint that passed and now fails. A lint that already fails before the change is fine as long as
 * the count does not go up; a lint whose problems cannot be counted on both sides is not rejected, and the note says it
 * could not be compared. The baseline is cached until {@link LintGate.invalidate} (a kept fix changes the tree).
 */
export class LintGate {
  private baseline: Promise<CommandRun> | undefined;

  constructor(
    private readonly options: { command: string; timeoutMs: number; projectRoot: string },
  ) {}

  /** Forget the cached baseline: the working tree changed. */
  invalidate(): void {
    this.baseline = undefined;
  }

  /**
   * @param workRoot - Project folder the fix applies to
   * @param fix - The fix that passed the other checks
   * @returns ok (with a note when lint could not judge the fix) or a rejection with the new lint output
   */
  async check(workRoot: string, fix: ProposedFix): Promise<LintOutcome> {
    const copy = copyProject(workRoot);
    try {
      linkNodeModules(this.options.projectRoot, copy, undefined, { passed: [], warnings: [] });
      this.baseline ??= runCommand(this.options.command, copy, this.options.timeoutMs);
      const before = await this.baseline;
      applyEdits(copy, fix.edits);
      const after = await runCommand(this.options.command, copy, this.options.timeoutMs);
      return judge(this.options.command, before, after);
    } finally {
      try {
        removeCopy(copy);
      } catch {
        // The verdict is decided; a copy a killed process still holds is left to the OS temp cleanup.
      }
    }
  }
}

function judge(command: string, before: CommandRun, after: CommandRun): LintOutcome {
  const was = lintProblems(before);
  const now = lintProblems(after);
  if (before.ok && !after.ok) {
    return { ok: false, reason: `lint got worse: ${command} passed before the change and fails after it (${after.detail})`, output: safeOutput(after.output) };
  }
  if (was !== undefined && now !== undefined) {
    if (now > was) return { ok: false, reason: `lint got worse: ${command} reports ${now} problems after the change, ${was} before`, output: safeOutput(after.output) };
    return { ok: true };
  }
  if (!after.ok && before.ok === false) return { ok: true, note: `lint could not be compared (${command} fails before and after and its problems cannot be counted)` };
  return { ok: true };
}
