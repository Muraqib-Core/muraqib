import { existsSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { createFixBranch, insideProject } from "./fix/apply.js";
import { DEFAULT_FIXERS } from "./fix/registry.js";
import { formatFixPreview } from "./fix/preview.js";
import { formatFixReport } from "./fix/report.js";
import { runFixSession, type FixSessionResult } from "./fix/session.js";
import type { FixMode, ProposedFix } from "./fix/types.js";
import { scanProjectFiles } from "../utils/file-scanner.js";
import { AI_FIX_USAGE, aiFailed, setupAiFix } from "./ai-fix/cli.js";
import { applyVerifyFlag } from "./verify-flags.js";

/** Help text printed for `muraqib-agent fix --help` and after a usage error. */
export const FIX_USAGE = `Usage: muraqib-agent fix [options]

Options:
  --project <path>         Project root (default: current directory)
  --dry-run                Propose only: write a patch file (default)
  --apply                  Apply fixes on a new git branch, asking before each one
  --out <file>             Patch file for propose mode (default: a new file in the OS temp folder, so the
                           working tree stays clean; the path is printed)
  --choose <id>=<option>   Answer a decision (repeatable)
  --max-fixes <n>          Stop after n accepted fixes
  --verify-cmd <command>   Also run this shell command on the fixed copy (repeatable, in order);
                           a fix is rejected if it passes before the fix and fails after it
  --verify-timeout <s>     Time limit per verify command in seconds (default 120)
  --no-lint-gate           Do not run the project's "npm run lint" before and after each fix. By default, when
                           package.json has a lint script, a fix that makes lint worse is rejected
  --offer-ignore-secret    Offer to hide findings the plan calls a likely false positive with a trailing
                           "muraqib-ignore-secret" comment. It only hides them (they are NOT fixed): nothing is
                           written without --apply and a [y/N] answer for each one, and they are counted apart
${AI_FIX_USAGE}  --osv                    Also list dependency advisories (OSV, uses the network). Manual issues only
  --docker                 Also list Docker findings from the scan layer. Manual issues only

Every fix is verified by re-running the audit on a copy: it is kept only if the issue
disappears and no new issue appears. That verification is always offline, even with --osv / --docker. Exit codes: 0 done, 1 --ai-fix could not do its job, 2 usage error, 3 audit failed.
`;

interface FixArgs {
  project: string;
  mode: FixMode;
  out?: string;
  choices: Map<string, string>;
  maxFixes?: number;
  verifyCommands: string[];
  verifyTimeoutMs?: number;
  osv: boolean;
  docker: boolean;
  offerIgnoreSecret: boolean;
  skipLint: boolean;
  aiFix: boolean;
  /** `--dry-run` typed explicitly (propose is also the default mode, which does not make a request a dry run). */
  dryRun: boolean;
}

/** Handles the flags that take no value (`--dry-run`, `--apply`, `--osv`, `--docker`); false when `arg` is another flag. */
function applySwitch(parsed: FixArgs, arg: string | undefined): boolean {
  if (arg === "--dry-run") {
    parsed.mode = "propose";
    parsed.dryRun = true;
  } else if (arg === "--ai-fix") parsed.aiFix = true;
  else if (arg === "--apply") parsed.mode = "apply";
  else if (arg === "--osv") parsed.osv = true;
  else if (arg === "--docker") parsed.docker = true;
  else if (arg === "--offer-ignore-secret") parsed.offerIgnoreSecret = true;
  else if (arg === "--no-lint-gate") parsed.skipLint = true;
  else return false;
  return true;
}

function parseFixArgs(args: readonly string[]): FixArgs | string {
  const parsed: FixArgs = { project: process.cwd(), mode: "propose", choices: new Map(), verifyCommands: [], osv: false, docker: false, offerIgnoreSecret: false, skipLint: false, aiFix: false, dryRun: false };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const next = (): string | undefined => {
      i += 1;
      return args[i];
    };
    if (applySwitch(parsed, arg)) continue;
    if (arg === "--project") {
      const v = next();
      if (v === undefined) return "--project needs a path";
      parsed.project = resolve(v);
    } else if (arg === "--out") {
      const v = next();
      if (v === undefined) return "--out needs a file";
      parsed.out = v;
    } else if (arg === "--choose") {
      const match = /^([^=]+)=(.+)$/.exec(next() ?? "");
      if (match?.[1] === undefined || match[2] === undefined) return "--choose needs <id>=<option>";
      parsed.choices.set(match[1], match[2]);
    } else if (arg === "--max-fixes") {
      const n = Number(next());
      if (!Number.isInteger(n) || n < 0) return "--max-fixes needs a non-negative integer";
      parsed.maxFixes = n;
    } else if (arg === "--verify-cmd" || arg === "--verify-timeout") {
      const problem = applyVerifyFlag(parsed, arg, next());
      if (problem !== undefined) return problem;
    } else return `Unknown argument: ${arg ?? ""}`;
  }
  return parsed;
}

/** Above this many source files `fix` is slow, because it audits the whole project again after every fix. */
export const LARGE_PROJECT_FILE_COUNT = 2000;
/** Extensions counted as source when deciding whether the project is large. */
const COUNTED_EXTENSIONS: string[] = ["ts", "tsx", "js", "jsx"];

/**
 * A one-line warning for a project too large for `fix` to finish quickly, or `undefined` for a small one.
 * `fix` re-runs the full audit before and after each fix, so its time grows with the number of source files
 * and with the number of fixes.
 *
 * @param projectRoot - Project root
 * @returns The notice to print, or `undefined` when the project has at most {@link LARGE_PROJECT_FILE_COUNT} source files
 */
export function largeProjectNotice(projectRoot: string): string | undefined {
  const files = scanProjectFiles(projectRoot, COUNTED_EXTENSIONS).length;
  if (files <= LARGE_PROJECT_FILE_COUNT) return undefined;
  return `Note: ${files} source files found. fix audits the whole project again after every fix, so the total time grows with the project size and the number of fixes. Use --max-fixes <n> to limit it.\n`;
}

async function askApproval(fix: ProposedFix, projectRoot: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const files = fix.edits.map((e) => e.file).join(", ");
    process.stderr.write(`\n${formatFixPreview(fix, projectRoot)}\n`);
    for (const warning of fix.warnings) process.stderr.write(`WARNING: ${warning}\n`);
    return /^y(es)?$/i.test((await rl.question(`Apply "${fix.title}" (${files})? [y/N] `)).trim());
  } finally {
    rl.close();
  }
}

/** The question for ONE suppression. It says plainly that the finding is hidden, not fixed; only `y` or `yes` counts. */
async function askSuppress(fix: ProposedFix, projectRoot: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    process.stderr.write(`\n${formatFixPreview(fix, projectRoot)}\n`);
    for (const warning of fix.warnings) process.stderr.write(`WARNING: ${warning}\n`);
    return /^y(es)?$/i.test((await rl.question(`Hide this finding with muraqib-ignore-secret (it is NOT fixed)? [y/N] `)).trim());
  } finally {
    rl.close();
  }
}

/**
 * Where `fix` writes its patch when `--out` is not given: a new private folder in the OS temp directory,
 * never the project, so a dry run leaves the working tree clean and `fix --apply` can follow it.
 */
export function defaultPatchPath(): string {
  return join(mkdtempSync(join(tmpdir(), "muraqib-agent-")), "fix.patch");
}

/** `muraqib-agent fix`: returns the process exit code. */
export async function runFixCli(args: readonly string[]): Promise<number> {
  if (args.includes("-h") || args.includes("--help")) {
    process.stdout.write(FIX_USAGE);
    return 0;
  }
  const parsed = parseFixArgs(args);
  if (typeof parsed === "string") {
    process.stderr.write(`${parsed}\n${FIX_USAGE}`);
    return 2;
  }
  if (!existsSync(parsed.project) || !statSync(parsed.project).isDirectory()) {
    process.stderr.write(`Project path not found or not a directory: ${parsed.project}\n`);
    return 2;
  }
  const ai = parsed.aiFix ? setupAiFix(parsed.project, parsed.verifyCommands, parsed.dryRun) : undefined;
  if (ai !== undefined && "blocked" in ai) {
    process.stderr.write(`AI fix did not run: ${ai.blocked}\n`);
    return 1;
  }
  if (parsed.mode === "apply") {
    if (!process.stdin.isTTY) {
      process.stderr.write("apply mode asks for approval of every fix and needs an interactive terminal\n");
      return 2;
    }
    const own = parsed.out === undefined ? undefined : insideProject(parsed.project, resolve(parsed.out));
    const branch = createFixBranch(parsed.project, new Date(), own === undefined ? [] : [own]);
    if (!branch.ok) {
      process.stderr.write(`${branch.reason}\n`);
      return 2;
    }
    process.stderr.write(`Working on new branch ${branch.branch} (changes are not committed)\n`);
  }
  const notice = largeProjectNotice(parsed.project);
  if (notice !== undefined) process.stderr.write(notice);
  const result = await runFixSession({ ...(ai === undefined ? {} : { aiFix: ai.hook }), projectRoot: parsed.project, mode: parsed.mode, choices: parsed.choices, fixers: DEFAULT_FIXERS, approve: (fix) => askApproval(fix, parsed.project), maxFixes: parsed.maxFixes, verifyCommands: parsed.verifyCommands, verifyTimeoutMs: parsed.verifyTimeoutMs, skipLint: parsed.skipLint, scan: { osv: parsed.osv, docker: parsed.docker }, ...(parsed.offerIgnoreSecret ? { suppress: { confirm: (fix: ProposedFix) => askSuppress(fix, parsed.project) } } : {}) });
  return report(result, parsed);
}

/** Writes the patch, prints the report and picks the exit code: 3 audit failed, 1 `--ai-fix` did not do its job, else 0. */
function report(result: FixSessionResult, parsed: FixArgs): number {
  let patchPath: string | undefined;
  if (parsed.mode === "propose" && result.patch !== "") {
    patchPath = parsed.out === undefined ? defaultPatchPath() : resolve(parsed.out);
    writeFileSync(patchPath, result.patch, "utf-8");
  }
  process.stdout.write(formatFixReport(result, patchPath));
  if (!result.ok) return 3;
  if (!aiFailed(result.ai)) return 0;
  process.stderr.write(`AI fix did not do its job: ${result.ai?.failure ?? ""}\n`);
  return 1;
}
