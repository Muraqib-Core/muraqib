import { escapeControls, sanitizeForDisplay } from "../utils/safe-output.js";
import { TRUSTED_PROJECT_NOTICE } from "./fix/command-check.js";
import { existsSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import type { AgentIssue } from "../agent/types.js";
import { applyBlocker, createFixBranch, insideProject } from "./fix/apply.js";
import { largeProjectNotice } from "./fix-cli.js";
import { DEFAULT_FIXERS } from "./fix/registry.js";
import { auditOnlyNote, notCheckedSummary, testGateLine } from "./fix/layers.js";
import { runFixSession, type FixSessionOptions, type FixSessionResult } from "./fix/session.js";
import { DEFAULT_TEST_TIMEOUT_MS, testGateNotice, testGatePlan } from "./fix/test-gate.js";
import type { AiFixHook, FixDecision } from "./fix/types.js";
import { unknownModuleMessage } from "./modules.js";
import { createPlan } from "./planner.js";
import { formatPrDescription } from "./pr-description.js";
import { buildRunReport, type RunReportData } from "./run/report.js";
import { AI_FIX_USAGE, aiFailed, aiIdleNotice, aiLines, setupAiFix } from "./ai-fix/cli.js";
import { suppressedSentence, suppressionTotals, attribution } from "./fix/suppress.js";
import { MAX_LISTED, SEVERITIES, fixLines, leftForYou, newIssues, onlyModules, planBrief, secretAdvice, severityCounts } from "./run/summary.js";
import type { AgentPlan } from "./types.js";
import { applyVerifyFlag } from "./verify-flags.js";
import { assertWriteStaysInside } from "../shared/fs-safe.js";

/** Help text printed for `muraqib-agent run --help` and after a usage error. */
export const RUN_USAGE = `Usage: muraqib-agent run [options]

The whole loop in one command: audit and plan, verify the fixes on a temporary copy, ask ONCE, apply them on a
new git branch, audit the real project again and write a report. Nothing is committed, pushed or deleted.

Options:
  --project <path>         Project root (default: current directory)
  --dry-run                Stop after the list of accepted fixes: nothing is written to the project
  --yes, -y                Do not ask; apply the accepted fixes (needed in CI, where there is no terminal)
  --report <file>          Write the Markdown report here (default: a new file in the OS temp folder,
                           so the working tree stays clean; the path is printed)
  --pr-description         Print the PR text (title and body) at the end
  --module <name>          Audit and fix only this module, or a part of its name such as "secret" (repeatable)
  --all                    List every step in the plan summary, info-level ones too
  --choose <id>=<option>   Answer a decision (repeatable); without it, a terminal asks and --yes leaves it for you
  --max-fixes <n>          Stop after n accepted fixes
  --verify-cmd <command>   Also run this shell command on the fixed copy and on the applied project (repeatable);
                           a fix is rejected if it passes before the fix and fails after it
  --verify-timeout <s>     Time limit per verify command in seconds (default 120; the test gate: 300)
  --no-lint-gate           Do not run lint before and after each fix. By default a fix that makes lint worse is
                           rejected: the project's "npm run lint" when it has a lint script, else the local ESLint/Biome
                           (when a config and the binary exist) on only the changed files
  --no-tsc-gate            Do not run "tsc --noEmit" before and after each fix. By default, with a tsconfig.json and
                           the project's own TypeScript, a fix that adds compiler errors is rejected
  --no-test-gate           Do not run the project's tests. By default "npm test" runs once on the untouched project and
                           once after the batch of kept fixes (2 runs, each limited by --verify-timeout, default 300s);
                           failing tests reject the batch in propose mode
  --offer-ignore-secret    Offer to hide findings the plan calls a likely false positive with a trailing
                           "muraqib-ignore-secret" comment. They are only hidden, never fixed, and are counted apart.
                           Each one needs its own [y/N] answer at a terminal: --yes does NOT answer it
${AI_FIX_USAGE}  --osv                    Also list dependency advisories (OSV, uses the network). Manual items only
  --docker                 Also list Docker findings from the scan layer. Manual items only
  -h, --help               Show this help

Examples:
  muraqib-agent run --dry-run                 see what would be fixed, change nothing
  muraqib-agent run                           ask once, then apply on a new branch
  muraqib-agent run --yes --report run.md     CI or scripts: no question, report in run.md

Trust: ${TRUSTED_PROJECT_NOTICE}

Applying needs a git repository with a clean working tree; it works on a new branch agent/fix-<time> and never
touches your current branch. The changes are left uncommitted for you to review. To undo: git restore . && git clean -fd && git switch <previous branch>.

Exit codes: 0 completed (also when manual items remain, or nothing was fixable), 1 error (audit failed, not a git
repository, dirty tree, an accepted fix was not applied, a new issue appeared), 2 usage error (bad option, missing
folder, or no terminal and no --yes).
`;

interface RunArgs {
  project: string;
  dryRun: boolean;
  yes: boolean;
  report?: string;
  prDescription: boolean;
  modules: string[];
  all: boolean;
  choices: Map<string, string>;
  maxFixes?: number;
  verifyCommands: string[];
  verifyTimeoutMs?: number;
  osv: boolean;
  docker: boolean;
  offerIgnoreSecret: boolean;
  skipLint: boolean;
  skipTsc: boolean;
  skipTests: boolean;
  aiFix: boolean;
  /** Built once for the whole run (so the code is sent at most once); set by `execute`. */
  aiHook?: AiFixHook;
  /** Set when `--ai-fix` did not do its job: the run then exits with 1. */
  aiFailure?: string | undefined;
  /** Set once the AI step's result was looked at, so a run that stops earlier can say the step never ran. */
  aiSeen?: boolean;
}

/** Everything `run` needs from its surroundings; tests replace it, the real CLI uses {@link processIo}. */
export interface RunIo {
  /** True when a person can answer a question. */
  interactive: boolean;
  /** Asks one question and returns the typed answer. */
  ask(question: string): Promise<string>;
  out(text: string): void;
  err(text: string): void;
  now(): Date;
  /** A fresh private folder for the default report path. */
  tempDir(): string;
}

/** The real terminal. */
export function processIo(): RunIo {
  return {
    interactive: process.stdin.isTTY === true,
    async ask(question) {
      const rl = createInterface({ input: process.stdin, output: process.stderr });
      try {
        return await rl.question(question);
      } finally {
        rl.close();
      }
    },
    out: (text) => void process.stdout.write(text),
    err: (text) => void process.stderr.write(text),
    now: () => new Date(),
    tempDir: () => mkdtempSync(join(tmpdir(), "muraqib-agent-")),
  };
}

/** Handles the flags that take no value; false when `arg` is another flag. */
function applySwitch(parsed: RunArgs, arg: string | undefined): boolean {
  if (arg === "--dry-run") parsed.dryRun = true;
  else if (arg === "--yes" || arg === "-y") parsed.yes = true;
  else if (arg === "--pr-description") parsed.prDescription = true;
  else if (arg === "--all") parsed.all = true;
  else if (arg === "--osv") parsed.osv = true;
  else if (arg === "--docker") parsed.docker = true;
  else if (arg === "--offer-ignore-secret") parsed.offerIgnoreSecret = true;
  else if (arg === "--no-lint-gate") parsed.skipLint = true;
  else if (arg === "--no-tsc-gate") parsed.skipTsc = true;
  else if (arg === "--no-test-gate") parsed.skipTests = true;
  else if (arg === "--ai-fix") parsed.aiFix = true;
  else return false;
  return true;
}

function parseRunArgs(args: readonly string[]): RunArgs | string {
  const parsed: RunArgs = { project: process.cwd(), dryRun: false, yes: false, prDescription: false, modules: [], all: false, choices: new Map(), verifyCommands: [], osv: false, docker: false, offerIgnoreSecret: false, skipLint: false, skipTsc: false, skipTests: false, aiFix: false };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const next = (): string | undefined => {
      i += 1;
      return args[i];
    };
    if (applySwitch(parsed, arg)) continue;
    const problem = applyValueFlag(parsed, arg, next);
    if (problem !== undefined) return problem;
  }
  return parsed;
}

/** Handles the flags that take a value; returns a usage error, or `undefined` when the flag was understood. */
function applyValueFlag(parsed: RunArgs, arg: string | undefined, next: () => string | undefined): string | undefined {
  if (arg === "--project" || arg === "--report" || arg === "--module") {
    const value = next();
    if (value === undefined || value === "") return `${arg} needs a value`;
    if (arg === "--project") parsed.project = resolve(value);
    else if (arg === "--report") parsed.report = value;
    else parsed.modules.push(value);
    return undefined;
  }
  if (arg === "--choose") {
    const match = /^([^=]+)=(.+)$/.exec(next() ?? "");
    if (match?.[1] === undefined || match[2] === undefined) return "--choose needs <id>=<option>";
    parsed.choices.set(match[1], match[2]);
    return undefined;
  }
  if (arg === "--max-fixes") {
    const n = Number(next());
    if (!Number.isInteger(n) || n < 0) return "--max-fixes needs a non-negative integer";
    parsed.maxFixes = n;
    return undefined;
  }
  if (arg === "--verify-cmd" || arg === "--verify-timeout") return applyVerifyFlag(parsed, arg, next());
  return `Unknown argument: ${arg ?? ""}`;
}

/** A usage error found before any work starts, or `undefined`. */
function usageProblem(parsed: RunArgs, io: RunIo): string | undefined {
  const modules = unknownModuleMessage(parsed.modules);
  if (modules !== undefined) return modules;
  if (!existsSync(parsed.project) || !statSync(parsed.project).isDirectory()) return `Project path not found or not a directory: ${parsed.project}`;
  if (!parsed.dryRun && !parsed.yes && !io.interactive) {
    return "run asks once before it changes your project and there is no terminal to answer: nothing was changed. Add --yes to apply without asking, or --dry-run to only see what would be fixed";
  }
  return undefined;
}

/** The session options both runs (verification and apply) share. */
function sessionOptions(parsed: RunArgs, mode: FixSessionOptions["mode"], choices: ReadonlyMap<string, string>, io: RunIo): FixSessionOptions {
  return {
    projectRoot: parsed.project,
    mode,
    choices,
    fixers: onlyModules(DEFAULT_FIXERS, parsed.modules),
    maxFixes: parsed.maxFixes,
    verifyCommands: parsed.verifyCommands,
    verifyTimeoutMs: parsed.verifyTimeoutMs,
    skipLint: parsed.skipLint,
    skipTypeCheck: parsed.skipTsc,
    // The apply run repeats the batch the dry run already tested, so it does not run the tests a second time.
    skipTests: parsed.skipTests || mode === "apply",
    scan: { osv: parsed.osv, docker: parsed.docker },
    ...(mode === "apply" ? { approve: async (): Promise<boolean> => true } : {}),
    ...(parsed.aiHook === undefined ? {} : { aiFix: parsed.aiHook }),
    ...(parsed.offerIgnoreSecret ? { suppress: suppressOptions(mode, parsed, io) } : {}),
  };
}

/**
 * The suppression offer of a run. Each suppression needs its own typed `y` at a terminal: `--yes` skips the one question
 * about the fixes, but hiding a finding is a different decision, so `--yes` (or no terminal) answers no, and says so.
 */
function suppressOptions(mode: FixSessionOptions["mode"], parsed: RunArgs, io: RunIo): NonNullable<FixSessionOptions["suppress"]> {
  if (mode === "propose") return {};
  return {
    async confirm(fix) {
      if (parsed.yes || !io.interactive) {
        io.out(`  - not suppressed (needs your answer at a terminal; --yes does not give it): ${escapeControls(fix.title)}\n`);
        return false;
      }
      io.out(`\n${escapeControls(fix.title)}\n  ${fix.warnings.map(escapeControls).join("\n  ")}\n`);
      return /^y(es)?$/i.test((await io.ask("Hide this finding with muraqib-ignore-secret (it is NOT fixed)? [y/N] ")).trim());
    },
  };
}

/** Asks the user for each decision (`fix` only prints them); an unknown or empty answer leaves the decision open. */
async function askDecisions(decisions: readonly FixDecision[], io: RunIo): Promise<Map<string, string>> {
  const answers = new Map<string, string>();
  for (const decision of decisions) {
    const keys = decision.options.map((o) => o.key);
    const menu = decision.options.map((o) => `  ${o.key}: ${escapeControls(o.label)}`).join("\n");
    const answer = (await io.ask(`\n${escapeControls(decision.question)}\n${menu}\nChoose ${keys.join("/")} (Enter to leave it): `)).trim();
    if (keys.includes(answer)) answers.set(decision.issueId, answer);
  }
  return answers;
}

function verifiedOf(result: FixSessionResult): FixSessionResult["outcomes"] {
  return result.outcomes.filter((o) => o.status === "verified");
}

/** Findings `--offer-ignore-secret` could hide, listed apart from the fixes and labelled as hiding, never fixing. */
function printSuppressible(result: FixSessionResult, io: RunIo): void {
  const offered = (sanitizeForDisplay(result.suppressions) ?? []).filter((o) => o.status === "verified");
  if (offered.length === 0) return;
  io.out(`Could be hidden with muraqib-ignore-secret (NOT fixes: the code stays as it is): ${offered.length}\n`);
  for (const o of offered.slice(0, MAX_LISTED)) io.out(`  - ${o.fix.title}\n      ${o.fix.warnings.join(" ")}\n`);
}

/** Prints the verified fixes, the rejected ones with their reasons and what was left, for one verification run. */
function printVerification(rawResult: FixSessionResult, io: RunIo, parsed: RunArgs): void {
  const result = sanitizeForDisplay(rawResult);
  const verified = verifiedOf(result);
  const rejected = result.outcomes.filter((o) => o.status === "rejected");
  io.out(`Accepted fixes: ${verified.length}${auditOnlyNote(verified.map((o) => o.checks))}\n`);
  for (const o of verified) io.out(`${fixLines(o).join("\n")}\n`);
  for (const line of notCheckedSummary(verified.map((o) => o.checks))) io.out(`  ${line}\n`);
  if (rejected.length > 0) io.out(`Rejected fixes: ${rejected.length}\n`);
  for (const o of rejected) io.out(`  - ${o.fix.title}: ${o.note ?? "rejected by the verification"}\n`);
  if (result.testGate !== undefined) io.out(`${testGateLine(result.testGate)}\n`);
  printSuppressible(result, io);
  for (const line of aiLines(result.ai)) io.out(`${line}\n`);
  if (aiFailed(result.ai)) parsed.aiFailure = result.ai?.failure;
  if (parsed.aiFix && result.ai !== undefined) {
    parsed.aiSeen = true;
    const idle = aiIdleNotice(result.ai);
    if (idle !== undefined) io.err(`${idle}\n`);
  }
  for (const d of result.decisions.slice(0, MAX_LISTED)) io.out(`Decision needed: ${d.question}\n    ${d.options.map((opt) => `--choose ${d.issueId}=${opt.key}`).join("   ")}\n`);
  if (result.decisions.length > MAX_LISTED) io.out(`... and ${result.decisions.length - MAX_LISTED} more decision(s): run muraqib-agent fix to see them all\n`);
}

/** Prints the manual items with a reason (at most {@link MAX_LISTED}), the secret advice and the pointer to the rest. */
function printLeft(plan: AgentPlan, io: RunIo): void {
  const { listed, unexplained } = leftForYou(sanitizeForDisplay(plan));
  io.out("Left for you:\n");
  if (listed.length === 0 && unexplained === 0) io.out("  nothing\n");
  for (const item of listed.slice(0, MAX_LISTED)) io.out(`  - [${item.severity}] ${item.code}${item.file === undefined ? "" : ` ${item.file}`}: ${item.note}\n`);
  const more = listed.length - MAX_LISTED + unexplained;
  if (more > 0) io.out(`  ... and ${more} more manual item(s): see the report, or run muraqib-agent plan\n`);
}

/** Reminders that come with moved secrets (rotate them, set the variable, mind the type); nothing is printed when no secret moved. */
function printRemember(result: FixSessionResult, io: RunIo): void {
  const advice = secretAdvice(sanitizeForDisplay(result));
  if (advice.length > 0) io.out(`Remember:\n${advice.map((a) => `  - ${a}\n`).join("")}`);
}

/** Where the report goes: `--report`, else a new file in a private temp folder (never the project). */
function reportPath(parsed: RunArgs, io: RunIo): string {
  return parsed.report === undefined ? join(io.tempDir(), "run-report.md") : resolve(parsed.report);
}

function writeReport(projectRoot: string, data: RunReportData, path: string, io: RunIo): void {
  assertWriteStaysInside(projectRoot, path);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, buildRunReport(data), "utf-8");
  io.out(`Report: ${path}\n`);
}

/** The audit of the project as it is now, with its raw issues. */
async function auditNow(parsed: RunArgs): Promise<{ plan: AgentPlan; issues: AgentIssue[] }> {
  let issues: AgentIssue[] = [];
  const plan = await createPlan({ projectRoot: parsed.project, modules: parsed.modules.length > 0 ? parsed.modules : undefined, osv: parsed.osv, docker: parsed.docker }, (found) => {
    issues = found;
  });
  return { plan, issues };
}

/** What the user can do next, printed last. */
function printNextSteps(io: RunIo, data: RunReportData): void {
  io.out("\nNext steps:\n");
  if (data.outcome === "applied" && data.branch !== undefined && data.previous !== undefined) {
    io.out("  review:  git status && git diff        (nothing is committed; new files only show in git status)\n");
    io.out(`  keep:    git add -A && git commit       (then: git diff ${data.previous}..${data.branch})\n`);
    io.out(`  undo:    git restore . && git clean -fd && git switch ${data.previous}   (then: git branch -D ${data.branch})\n`);
    io.out("  PR text: muraqib-agent pr-description  (or run again with --pr-description)\n");
  } else if (data.outcome === "dry-run") {
    io.out("  apply:   muraqib-agent run              (asks once, works on a new branch)\n");
  }
  io.out("  rest:    muraqib-agent plan             (the manual items, with reasons)\n");
}

/** What the verification run found and the answers it was made with (typed `--choose` values plus the ones a terminal gave). */
interface Verification {
  result: FixSessionResult;
  choices: Map<string, string>;
}

/** Verifies the fixes on a temp copy, asking the open decisions once when a person is there. */
async function verifyStep(parsed: RunArgs, io: RunIo): Promise<Verification> {
  let choices = new Map(parsed.choices);
  let result = await runFixSession(sessionOptions(parsed, "propose", choices, io));
  if (result.ok && result.decisions.length > 0 && io.interactive && !parsed.yes) {
    const answers = await askDecisions(result.decisions, io);
    if (answers.size > 0) {
      choices = new Map([...choices, ...answers]);
      result = await runFixSession(sessionOptions(parsed, "propose", choices, io));
    }
  }
  return { result, choices };
}

/**
 * `muraqib-agent run`: the audit, plan, verified fixes, one confirmation, apply on a new branch, re-audit and
 * Markdown report in one command. It only composes the existing pieces (`createPlan`, `runFixSession` in propose and
 * apply mode, `createFixBranch`); it never commits, pushes or removes files.
 *
 * @param args - Arguments after `run`
 * @param io - The terminal (tests pass a fake)
 * @returns The exit code: 0 completed, 1 error or a new issue, 2 usage error
 */
export async function runRunCli(args: readonly string[], io: RunIo = processIo()): Promise<number> {
  if (args.includes("-h") || args.includes("--help")) {
    io.out(RUN_USAGE);
    return 0;
  }
  const parsed = parseRunArgs(args);
  if (typeof parsed === "string") {
    io.err(`${parsed}\n${RUN_USAGE}`);
    return 2;
  }
  const problem = usageProblem(parsed, io);
  if (problem !== undefined) {
    io.err(`${problem}\n`);
    return 2;
  }
  return execute(parsed, io);
}

/** Steps 1 to 5, then the exit code: a run whose `--ai-fix` did not do its job never exits 0. */
async function execute(parsed: RunArgs, io: RunIo): Promise<number> {
  if (parsed.aiFix) {
    const setup = setupAiFix(parsed.project, parsed.verifyCommands, parsed.dryRun);
    if ("blocked" in setup) {
      io.err(`AI fix did not run: ${escapeControls(setup.blocked)}\n`);
      return 1;
    }
    parsed.aiHook = setup.hook;
  }
  const code = await executeSteps(parsed, io);
  if (parsed.aiFix && parsed.aiSeen !== true) io.err(`${aiIdleNotice(undefined) ?? ""}\n`);
  if (parsed.aiFailure === undefined) return code;
  io.err(`AI fix did not do its job: ${escapeControls(parsed.aiFailure)}\n`);
  return Math.max(code, 1);
}

/** Steps 1 to 5 after the arguments are known to be usable. */
async function executeSteps(parsed: RunArgs, io: RunIo): Promise<number> {
  const report = reportPath(parsed, io);
  const own = insideProject(parsed.project, report);
  if (!parsed.dryRun) {
    const blocker = applyBlocker(parsed.project, own === undefined ? [] : [own]);
    if (blocker !== undefined) {
      io.err(`${escapeControls(blocker)}\nTip: --dry-run shows what would be fixed without touching the project.\n`);
      return 1;
    }
  }
  io.err(`Note: ${TRUSTED_PROJECT_NOTICE}\n`);
  const notice = largeProjectNotice(parsed.project);
  if (notice !== undefined) io.err(notice);
  io.err(testGateNotice(testGatePlan(parsed.project, parsed.verifyCommands, parsed.skipTests), parsed.verifyTimeoutMs ?? DEFAULT_TEST_TIMEOUT_MS));

  io.out("Step 1: audit and plan\n");
  const before = await auditNow(parsed);
  if (!before.plan.ok) {
    io.err(`The audit could not run: ${escapeControls(before.plan.error ?? "unknown error")}\n`);
    return 1;
  }
  for (const line of planBrief(sanitizeForDisplay(before.plan), parsed.all)) io.out(`  ${line}\n`);

  io.out("\nStep 2: verify the fixes on a temporary copy (your project is not touched)\n");
  const { result: dry, choices } = await verifyStep(parsed, io);
  if (!dry.ok) {
    io.err(`The verification could not run: ${escapeControls(dry.error ?? "unknown error")}\n`);
    return 1;
  }
  printVerification(dry, io, parsed);
  const base: RunReportData = { projectRoot: parsed.project, outcome: "dry-run", planBefore: before.plan, dry, introduced: [] };
  const verified = verifiedOf(dry);
  if (verified.length === 0 && !suppressionsToAsk(parsed, io, dry)) return finishWithout(parsed, io, base, report, dry);
  if (parsed.dryRun) {
    io.out("\nDry run: nothing was written to your project.\n");
    printLeft(before.plan, io);
    printRemember(dry, io);
    return finish(parsed, io, base, report, 0, dry);
  }
  return confirmAndApply(parsed, io, base, report, before, choices);
}

/**
 * True when the run goes on to ask about suppressions. When some were offered but cannot be asked (`--yes`, no
 * terminal), it says so, because a hidden finding needs an answer of its own that `--yes` does not give.
 */
function suppressionsToAsk(parsed: RunArgs, io: RunIo, dry: FixSessionResult): boolean {
  const offered = (dry.suppressions ?? []).filter((o) => o.status === "verified").length;
  if (offered === 0 || parsed.dryRun) return false;
  if (!parsed.yes && io.interactive) return true;
  io.out("Suppressions need your own answer at a terminal (--yes does not give it): nothing will be hidden.\n");
  return false;
}

/** Nothing could be verified: say why in plain words, leave the project alone. */
function finishWithout(parsed: RunArgs, io: RunIo, base: RunReportData, report: string, dry: FixSessionResult): number {
  const rejected = dry.outcomes.some((o) => o.status === "rejected");
  const fixable = base.planBefore.steps.some((s) => s.autoFixable);
  io.out(rejected ? "\nNo fix passed the verification, so nothing was changed.\n" : fixable ? "\nNo fix could be proposed, so nothing was changed.\n" : "\nNothing the agent can fix automatically: nothing was changed.\n");
  printLeft(base.planBefore, io);
  return finish(parsed, io, { ...base, outcome: "nothing-to-fix" }, report, 0, dry);
}

/** Writes the report, prints the hints and returns the code. */
function finish(parsed: RunArgs, io: RunIo, data: RunReportData, report: string, code: number, result: FixSessionResult): number {
  if (parsed.prDescription) {
    const pr = formatPrDescription(data.planBefore, data.applied ?? result);
    io.out(`\nPR title: ${pr.title}\n\n${pr.body}`);
  }
  io.out("\n");
  writeReport(parsed.project, data, report, io);
  printNextSteps(io, data);
  return code;
}

/** Step 3 (the one question) and steps 4 and 5. */
async function confirmAndApply(parsed: RunArgs, io: RunIo, base: RunReportData, report: string, before: { plan: AgentPlan; issues: AgentIssue[] }, choices: ReadonlyMap<string, string>): Promise<number> {
  const dry = base.dry as FixSessionResult;
  const count = verifiedOf(dry).length;
  io.out(parsed.yes ? "\nStep 3: confirmation skipped (--yes)\n" : "\nStep 3: confirm\n");
  const offered = (dry.suppressions ?? []).filter((o) => o.status === "verified").length;
  const then = offered > 0 && !parsed.yes ? ` You will then be asked about each of ${offered} suppression(s), which hide a finding and do not fix it.` : "";
  const approved = parsed.yes || /^y(es)?$/i.test((await io.ask(`Apply ${count} accepted fix(es)${auditOnlyNote(verifiedOf(dry).map((o) => o.checks))} on a new branch?${then} [y/N] `)).trim());
  if (!approved) {
    io.out("Nothing was changed.\n");
    printLeft(before.plan, io);
    return finish(parsed, io, { ...base, outcome: "declined" }, report, 0, dry);
  }
  const own = insideProject(parsed.project, report);
  const branch = createFixBranch(parsed.project, io.now(), own === undefined ? [] : [own]);
  if (!branch.ok) {
    io.err(`${escapeControls(branch.reason)}\n`);
    return 1;
  }
  io.out(`\nStep 4: apply on new branch ${branch.branch} (changes are not committed)\n`);
  const applied = await runFixSession(sessionOptions(parsed, "apply", choices, io));
  inheritTests(base.dry, applied);
  const done = applied.outcomes.filter((o) => o.status === "applied");
  for (const o of done) io.out(`  - ${escapeControls(o.fix.title)}\n`);
  const failed = applied.outcomes.filter((x) => x.status === "rejected");
  for (const o of failed) io.out(`  - NOT applied: ${escapeControls(`${o.fix.title}: ${o.note ?? "rejected by the verification"}`)}\n`);
  for (const o of (applied.suppressions ?? []).filter((x) => x.status === "applied")) io.out(`  - SUPPRESSED, not fixed: ${escapeControls(o.fix.title)}\n`);
  return reaudit(parsed, io, { ...base, outcome: "applied", applied, branch: branch.branch, previous: branch.previous }, report, before, { applied: done.length, failed: failed.length, verified: count });
}

/** The apply run did not test again: it carries over what the dry run's test layer said about the same fixes. */
function inheritTests(dry: FixSessionResult | undefined, applied: FixSessionResult): void {
  if (dry?.testGate === undefined) return;
  applied.testGate = { ...dry.testGate, reason: `${dry.testGate.reason ?? "tested"}${dry.testGate.state === "skipped" ? "" : " (in the dry run, on the same fixes)"}`.trim() };
  for (const o of applied.outcomes) {
    const before = dry.outcomes.find((x) => x.fix.id === o.fix.id)?.checks?.tests;
    if (o.checks !== undefined && before !== undefined) o.checks.tests = before;
  }
}

/** Step 5: audit the real, changed project and compare with the audit before. */
async function reaudit(parsed: RunArgs, io: RunIo, data: RunReportData, report: string, before: { plan: AgentPlan; issues: AgentIssue[] }, counts: { applied: number; failed: number; verified: number }): Promise<number> {
  io.out("\nStep 5: audit the real project again\n");
  const after = await auditNow(parsed);
  if (!after.plan.ok) {
    io.err(`The re-audit could not run: ${escapeControls(after.plan.error ?? "unknown error")}\n`);
    return 1;
  }
  const introduced = newIssues(before.issues, after.issues, parsed.project);
  const full: RunReportData = { ...data, planAfter: after.plan, introduced };
  const rows = SEVERITIES.map((s) => `${s} ${severityCounts(before.plan)[s]} -> ${severityCounts(after.plan)[s]}`).join(", ");
  const hidden = suppressionTotals(data.applied?.suppressions).suppressed;
  const split = attribution(before.plan.summary.total, after.plan.summary.total, hidden);
  io.out(`  Issues: ${before.plan.summary.total} -> ${after.plan.summary.total}  (${rows})${split === undefined ? "" : `  [${split}]`}\n`);
  if (parsed.offerIgnoreSecret) io.out(`  Hidden: ${suppressedSentence(hidden)}\n`);
  const unneeded = counts.verified - counts.applied - counts.failed;
  io.out(`  Fixes applied: ${counts.applied} of ${counts.verified} accepted${unneeded > 0 ? ` (${unneeded} no longer needed: an applied fix already covered it)` : ""}\n`);
  let code = 0;
  if (introduced.length > 0) {
    code = 1;
    io.out(`\n!! ${introduced.length} NEW ISSUE(S) APPEARED after the fixes:\n`);
    for (const issue of sanitizeForDisplay(introduced.slice(0, MAX_LISTED))) io.out(`   - [${issue.severity}] ${issue.code}${issue.file === undefined ? "" : ` ${issue.file}`}\n`);
    io.out(`   Undo everything: git restore . && git clean -fd && git switch ${data.previous ?? "<previous branch>"}  (then git branch -D ${data.branch ?? "<branch>"})\n`);
  }
  if (counts.failed > 0) {
    code = 1;
    io.out(`\n!! ${counts.failed} accepted fix(es) failed when applied to the real project (see above); the project holds only the ones that passed.\n`);
  }
  printLeft(after.plan, io);
  printRemember(data.applied as FixSessionResult, io);
  return finish(parsed, io, full, report, code, data.applied as FixSessionResult);
}
