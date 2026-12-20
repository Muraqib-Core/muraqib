import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { linkNodeModules, runCommand, safeOutput, type CommandRun } from "./command-check.js";
import { applyEdits, copyProject, removeCopy } from "./project-copy.js";
import type { ProposedFix } from "./types.js";

/** The command the gate runs when the project has a `lint` script: the project's own lint script. */
export const LINT_COMMAND = "npm run lint";

/** Linters the gate can run on the changed files when there is no `lint` script. */
export type LintTool = "eslint" | "biome";

/** File extensions each tool reads. A changed file with another extension is not linted. */
const LINTABLE: Record<LintTool, ReadonlySet<string>> = {
  eslint: new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"]),
  biome: new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".json", ".jsonc"]),
};

const ESLINT_CONFIGS: readonly string[] = [
  "eslint.config.js", "eslint.config.mjs", "eslint.config.cjs", "eslint.config.ts", "eslint.config.mts", "eslint.config.cts",
  ".eslintrc", ".eslintrc.js", ".eslintrc.cjs", ".eslintrc.json", ".eslintrc.yml", ".eslintrc.yaml",
];
const BIOME_CONFIGS: readonly string[] = ["biome.json", "biome.jsonc"];

/** A file name safe inside double quotes in a shell line: letters, digits, space and `_@+=,.-/` ("src/a b.ts" matches, "a$(x).ts" and `a"b.ts` do not). */
const SHELL_SAFE_NAME = /^[\w@+=,.\-/ ]+$/;

/** A leading byte-order mark: "\uFEFF{...}" matches, "{...}" does not. */
const BOM = /^\uFEFF/;

function readManifest(projectRoot: string): { scripts?: { lint?: unknown }; eslintConfig?: unknown } | undefined {
  const manifest = join(projectRoot, "package.json");
  if (!existsSync(manifest)) return undefined;
  try {
    return JSON.parse(readFileSync(manifest, "utf-8").replace(BOM, "")) as { scripts?: { lint?: unknown }; eslintConfig?: unknown };
  } catch {
    return undefined;
  }
}

/**
 * The lint command of a project, or `undefined` when its `package.json` has no `lint` script (then the gate falls back to
 * a local ESLint/Biome on the changed files, see {@link detectLinters}). The script is the project's own: it is run
 * exactly as `npm run lint`.
 *
 * @param projectRoot - Project folder
 * @returns `npm run lint` or `undefined`
 */
export function lintCommandFor(projectRoot: string): string | undefined {
  const script = readManifest(projectRoot)?.scripts?.lint;
  return typeof script === "string" && script.trim() !== "" ? LINT_COMMAND : undefined;
}

/** Whether the local binary of a tool is installed (`node_modules/.bin/<tool>`, or its `.cmd` shim on Windows). */
function hasBinary(projectRoot: string, tool: LintTool): boolean {
  const bin = join(projectRoot, "node_modules", ".bin", tool);
  return existsSync(bin) || existsSync(`${bin}.cmd`);
}

/** What {@link detectLinters} found: the tools that can run, and why the others cannot. */
export interface LinterDetection {
  tools: LintTool[];
  /** Why no tool is usable (no config at all, or a config without an installed binary). Set only when `tools` is empty. */
  reason?: string;
}

/**
 * Finds the linters a project without a `lint` script has: a config file (`eslint.config.*`, `.eslintrc*`, an
 * `eslintConfig` key, `biome.json`) AND the local binary. A config without its binary is reported, never run through a
 * download (`npx --no-install`).
 *
 * @param projectRoot - Project folder
 * @returns The usable tools, or the reason there is none
 */
export function detectLinters(projectRoot: string): LinterDetection {
  const configured: LintTool[] = [];
  if (ESLINT_CONFIGS.some((name) => existsSync(join(projectRoot, name))) || readManifest(projectRoot)?.eslintConfig !== undefined) configured.push("eslint");
  if (BIOME_CONFIGS.some((name) => existsSync(join(projectRoot, name)))) configured.push("biome");
  if (configured.length === 0) return { tools: [], reason: "no lint script and no ESLint/Biome config" };
  const tools = configured.filter((tool) => hasBinary(projectRoot, tool));
  if (tools.length > 0) return { tools };
  return { tools: [], reason: `${configured.join("/")} config found but the linter is not installed in node_modules` };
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
  // ESLint summary: "✖ 12 problems" and "1 problem" match, "12 errors" does not.
  const eslint = [...text.matchAll(/(\d+)\s+problems?\b/g)].at(-1);
  if (eslint?.[1] !== undefined) return Number(eslint[1]);
  // Biome summary: "Found 3 errors." and "Found 1 warning" match, "Found nothing" does not.
  const found = [...text.matchAll(/Found\s+(\d+)\s+(?:errors?|warnings?)/g)];
  if (found.length > 0) return found.reduce((sum, m) => sum + Number(m[1]), 0);
  return run.ok ? 0 : undefined;
}

/** Verdict of {@link LintGate.check}: it ran and passed, it did not run (with the reason), or it rejects the fix. */
export type LintOutcome =
  | { ok: true; ran: true; label: string; note?: string }
  | { ok: true; ran: false; reason: string; note?: string }
  | { ok: false; reason: string; output: string };

/** One before/after comparison the gate makes. `beforeCommand` is `undefined` when there is nothing to lint before (a new file). */
interface LintRun {
  label: string;
  beforeCommand: string | undefined;
  afterCommand: string;
}

/** The command line of a tool on a list of files. */
function toolCommand(tool: LintTool, files: readonly string[]): string {
  const quoted = files.map((file) => `"${file}"`).join(" ");
  return tool === "eslint" ? `npx --no-install eslint --no-error-on-unmatched-pattern -- ${quoted}` : `npx --no-install biome lint ${quoted}`;
}

/**
 * Runs the project's lint on a copy before and after a fix and rejects a fix that makes it worse: more reported
 * problems, or a lint that passed and now fails. A lint that already fails before the change is fine as long as the
 * count does not go up; a lint whose problems cannot be counted on both sides is not rejected, and the outcome says it
 * could not be compared. The baseline is cached until {@link LintGate.invalidate} (a kept fix changes the tree).
 *
 * With a `lint` script the whole `npm run lint` runs. Without one, the local ESLint/Biome (when a config and the binary
 * exist) runs on only the files the fix changes; with neither, the gate does not run and says why.
 */
export class LintGate {
  private readonly baselines = new Map<string, Promise<CommandRun>>();

  constructor(
    private readonly options: { script: string | undefined; tools: readonly LintTool[]; noLinterReason: string; timeoutMs: number; projectRoot: string },
  ) {}

  /** Forget the cached baselines: the working tree changed. */
  invalidate(): void {
    this.baselines.clear();
  }

  /** The comparisons to make for `fix`, or the reason there is none. */
  private runsFor(workRoot: string, fix: ProposedFix): LintRun[] | string {
    if (this.options.script !== undefined) return [{ label: this.options.script, beforeCommand: this.options.script, afterCommand: this.options.script }];
    if (this.options.tools.length === 0) return this.options.noLinterReason;
    const runs: LintRun[] = [];
    for (const tool of this.options.tools) {
      const files = [...new Set(fix.edits.map((e) => e.file))].filter((file) => LINTABLE[tool].has(extname(file).toLowerCase()) && SHELL_SAFE_NAME.test(file));
      if (files.length === 0) continue;
      const existing = files.filter((file) => existsSync(join(workRoot, file)));
      runs.push({ label: `${tool} on ${files.length} changed file${files.length === 1 ? "" : "s"}`, beforeCommand: existing.length === 0 ? undefined : toolCommand(tool, existing), afterCommand: toolCommand(tool, files) });
    }
    return runs.length > 0 ? runs : "the fix changes no file the linter reads";
  }

  /**
   * @param workRoot - Project folder the fix applies to
   * @param fix - The fix that passed the other checks
   * @returns ok (ran, or did not run with the reason) or a rejection with the new lint output
   */
  async check(workRoot: string, fix: ProposedFix): Promise<LintOutcome> {
    const runs = this.runsFor(workRoot, fix);
    if (typeof runs === "string") return { ok: true, ran: false, reason: runs };
    const copy = copyProject(workRoot);
    try {
      linkNodeModules(this.options.projectRoot, copy, undefined, { passed: [], warnings: [] });
      const afters = new Map<string, CommandRun>();
      const befores = runs.map((run) => this.before(run, copy));
      const baselines = await Promise.all(befores);
      applyEdits(copy, fix.edits);
      const notes: string[] = [];
      for (const [index, run] of runs.entries()) {
        const after = await runCommand(run.afterCommand, copy, this.options.timeoutMs);
        afters.set(run.label, after);
        const verdict = judge(run.label, baselines[index] as CommandRun, after);
        if (!verdict.ok) return verdict;
        if (verdict.note !== undefined) notes.push(verdict.note);
      }
      const label = `${runs.map((r) => r.label).join(" + ")} (not worse)`;
      if (notes.length > 0) return { ok: true, ran: false, reason: notes.join("; "), note: notes.join("; ") };
      return { ok: true, ran: true, label };
    } finally {
      try {
        removeCopy(copy);
      } catch {
        // The verdict is decided; a copy a killed process still holds is left to the OS temp cleanup.
      }
    }
  }

  private before(run: LintRun, copy: string): Promise<CommandRun> {
    if (run.beforeCommand === undefined) return Promise.resolve({ ok: true, tsErrors: 0, errorLines: [], detail: "", output: "" });
    let cached = this.baselines.get(run.beforeCommand);
    if (cached === undefined) {
      cached = runCommand(run.beforeCommand, copy, this.options.timeoutMs);
      this.baselines.set(run.beforeCommand, cached);
    }
    return cached;
  }
}

function judge(label: string, before: CommandRun, after: CommandRun): { ok: true; note?: string } | { ok: false; reason: string; output: string } {
  const was = lintProblems(before);
  const now = lintProblems(after);
  if (before.ok && !after.ok) {
    return { ok: false, reason: `lint got worse: ${label} passed before the change and fails after it (${after.detail})`, output: safeOutput(after.output) };
  }
  if (was !== undefined && now !== undefined) {
    if (now > was) return { ok: false, reason: `lint got worse: ${label} reports ${now} problems after the change, ${was} before`, output: safeOutput(after.output) };
    return { ok: true };
  }
  if (!after.ok && before.ok === false) return { ok: true, note: `lint could not be compared (${label} fails before and after and its problems cannot be counted)` };
  return { ok: true };
}
