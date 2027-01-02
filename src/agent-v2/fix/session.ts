import type { AgentIssue } from "../../agent/types.js";
import { createPlan, planFromIssues } from "../planner.js";
import { scanRequested, type AgentPlan, type FixClass, type PlanStep, type ScanFlags } from "../types.js";
import { CommandChecker, DEFAULT_VERIFY_TIMEOUT_MS, type CommandSummary } from "./command-check.js";
import { consoleMethodLookup } from "./console-rule.js";
import { lintStep, lintTreeChanged, testLayerFor, testLayerOf, typeCheckStep } from "./check-steps.js";
import type { FixChecks, LayerResult } from "./layers.js";
import type { TestGateResult } from "./test-gate.js";
import { makeSafePatch } from "./patch.js";
import { applyEdits, copyProject, linkRefusal, removeCopy, readIfExists } from "./project-copy.js";
import { suppressionFor } from "./suppress.js";
import { verifyFixDetailed, type VerifyDeps, type VerifyOutcome } from "./verify.js";
import type { AiFixHook, AiRunInfo, FixDecision, FixMode, Fixer, FixerResult, ProposedFix, FixContext } from "./types.js";

/** Fix classes in the order they are repaired: secrets before the env file so the file can list the new variable. */
const FIX_ORDER: readonly FixClass[] = ["floating-promise", "deprecated-buffer", "async-effect", "hardcoded-secret", "env-documentation", "env-gitignore", "config-engines", "tsconfig-flag"];
/** Safety net against a loop that never converges. */
const MAX_ROUNDS = 100;

/** Fate of one proposed fix: `applied` to disk, `verified` only, `rejected` by verification, or `declined` by the user. */
export type FixStatus = "applied" | "verified" | "rejected" | "declined";

/** Result for a single proposed fix, including why it was rejected or declined. */
export interface FixOutcome {
  fix: ProposedFix;
  status: FixStatus;
  /** Why it was rejected / declined, or a note such as "apply mode only". */
  note?: string;
  verification?: VerifyOutcome;
  /** Only with `verifyCommands`: commands that passed on the fixed copy, and warnings (such as an unusable baseline). */
  commandCheck?: CommandSummary;
  /** Only when a verify command rejected the fix: last lines of its output, redacted. */
  commandOutput?: string;
  /**
   * Set on every kept fix (applied or verified): what each layer said. A layer that did not run is `skipped` with the reason,
   * so a report can say "tests skipped (no test script)" instead of implying a check. The `tests` layer is filled in
   * after the whole batch of kept fixes was tested (see {@link FixSessionResult.testGate}).
   */
  checks?: FixChecks;
}

/** Inputs of {@link runFixSession}. */
export interface FixSessionOptions {
  projectRoot: string;
  mode: FixMode;
  choices?: ReadonlyMap<string, string> | undefined;
  fixers: readonly Fixer[];
  /** Apply mode only: asked once per verified fix; return false to skip it. */
  approve?: ((fix: ProposedFix) => Promise<boolean>) | undefined;
  verifyDeps?: VerifyDeps | undefined;
  maxFixes?: number | undefined;
  /**
   * Propose mode with the real audit only: reuse audit results that are provably about the current
   * tree (the round's plan as verification baseline, the after-fix audit as the next round's plan)
   * instead of auditing again. `false` forces the original audit-everything behavior. Default `true`.
   */
  reuseAudits?: boolean | undefined;
  /**
   * Opt-in scan layer (`osv` / `docker`) for the PLAN only, so its manual issues show up in the counts.
   * Verification never receives it: every before/after audit of a fix stays offline.
   */
  scan?: ScanFlags | undefined;
  /** Shell commands (for example a type-check) that must still pass on the fixed copy; see `CommandChecker`. */
  verifyCommands?: string[] | undefined;
  /** Time limit per verify command in milliseconds (default 120000). */
  verifyTimeoutMs?: number | undefined;
  /**
   * `--offer-ignore-secret`. Off unless set. The findings the plan calls a likely false positive are offered for a
   * one-line `muraqib-ignore-secret` comment. Propose mode only lists the ones that would work (nothing is written, not
   * even into the patch); apply mode asks `confirm` for each, and no answer (or no `confirm`) means no.
   * Suppressions are reported apart from fixes in {@link FixSessionResult.suppressions}.
   */
  suppress?: { confirm?: ((fix: ProposedFix) => Promise<boolean>) | undefined } | undefined;
  /**
   * Skip the lint gate. By default, when the project's `package.json` has a `lint` script, every fix (and every AI patch)
   * is also checked with `npm run lint` on a copy before and after, and rejected if lint gets worse.
   */
  skipLint?: boolean | undefined;
  /** Skip the `tsc --noEmit` layer that runs before and after every fix. By default it runs when the project has a tsconfig.json and its own TypeScript. */
  skipTypeCheck?: boolean | undefined;
  /**
   * Skip the test layer (`--no-test-gate`). By default, when the project has a `test` script (and no `--verify-cmd`, which
   * is the test layer then), `npm test` runs once on the untouched project and once after the batch of kept fixes.
   */
  skipTests?: boolean | undefined;
  /**
   * `--ai-fix`. Off unless set. For a `noImplicitAny` flip the compiler rejected, the hook asks a model for type annotations;
   * the flip plus the annotations is then verified as one fix (audit, compiler errors no higher than before, and the tests
   * of the hook must pass, with a failing baseline counting as a rejection) and, in apply mode, still asks `approve`.
   */
  aiFix?: AiFixHook | undefined;
}

/** Everything a fix session produced: per-fix outcomes, open decisions, skipped issues and the patch. */
export interface FixSessionResult {
  ok: boolean;
  error?: string;
  mode: FixMode;
  outcomes: FixOutcome[];
  decisions: FixDecision[];
  skipped: { issueId: string; reason: string }[];
  /** Unified diff of every accepted, secret-free fix (propose mode). Empty when there is nothing to patch. */
  patch: string;
  /** Issues in the plan before any fix, and still left after the last accepted fix. `undefined` when the audit failed. */
  issuesBefore?: number;
  /**
   * Issues left if every kept fix is applied. In propose mode that includes the fixes that remove a secret
   * (verified, but kept out of the patch file); they are counted by applying them to a throwaway copy, so the
   * number equals what `--apply` would leave. Absent when the audit failed.
   */
  issuesAfter?: number;
  /** Files whose accepted fixes are not in the patch because a changed line holds a secret; use apply mode for them. */
  patchOmitted?: string[];
  /** Manual (no fixer) issues among {@link issuesAfter}. */
  manualAfter?: number;
  /** True when the secret fixes could not be counted (their proposals changed while being replayed), so {@link issuesAfter} leaves them out. */
  secretFixesUncounted?: boolean;
  /**
   * Only with {@link FixSessionOptions.suppress}: what happened to each likely false positive. `applied` = the line now
   * carries the marker (the finding is hidden, NOT fixed); `verified` = it would work, nothing was written (propose mode);
   * `declined` = not confirmed; `rejected` = the verification refused it. Never counted among {@link outcomes}.
   */
  suppressions?: FixOutcome[];
  /** Manual steps the planner could explain (a fixer's `screen` gave a reason), for example a tracked `.env` and what to do about it. */
  manualNotes?: ManualNote[];
  /** Only with {@link FixSessionOptions.aiFix}: what the AI step did. A `failure` means it did not do its job. */
  ai?: AiRunInfo;
  /** The batch test layer: what ran, what it cost, or why it did not run. Set on every session that did not fail at the audit. */
  testGate?: TestGateInfo;
}

/** What the batch test layer did in a session (JSON-friendly; additive). */
export interface TestGateInfo {
  state: "ok" | "failed" | "skipped";
  /** The command that ran (or would have run); absent when there is no test layer. */
  command?: string;
  reason?: string;
  /** Redacted tail of a failing run. */
  output?: string;
  runs: number;
  durationMs: number;
  timeoutMs?: number;
  /** Propose mode only: true when failing tests made the session reject the whole batch (the patch is withheld). */
  batchRejected?: boolean;
}

/** Why one step is left to the user, and where. Never contains a secret value. */
export interface ManualNote {
  issueId: string;
  file?: string | undefined;
  reason: string;
}

/** Keeps the latest reason of every manual step the plan could explain. */
function rememberManualNotes(steps: readonly PlanStep[], notes: Map<string, ManualNote>): void {
  for (const note of manualNotesOf(steps)) notes.set(note.issueId, note);
}

const MANUAL_PREFIX = "needs manual fix: ";

/** The manual steps of a plan that carry a reason (the planner prints it on the `why:` line). */
function manualNotesOf(steps: readonly PlanStep[]): ManualNote[] {
  return steps.flatMap((step) => {
    const reason = step.reasons.find((r) => r.startsWith(MANUAL_PREFIX));
    return step.fixClass === "manual" && reason !== undefined ? [{ issueId: step.issueId, file: step.file, reason: reason.slice(MANUAL_PREFIX.length) }] : [];
  });
}

function groupByClass(steps: readonly PlanStep[]): Map<FixClass, PlanStep[]> {
  const groups = new Map<FixClass, PlanStep[]>();
  for (const step of steps) {
    if (!step.autoFixable) continue;
    const group = groups.get(step.fixClass);
    if (group === undefined) groups.set(step.fixClass, [step]);
    else group.push(step);
  }
  return groups;
}

function collectResults(fixers: readonly Fixer[], steps: readonly PlanStep[], root: string, originalRoot: string, choices: ReadonlyMap<string, string>, consoleMethod?: FixContext["consoleMethod"]): FixerResult[] {
  const groups = groupByClass(steps);
  const results: FixerResult[] = [];
  for (const fixClass of FIX_ORDER) {
    const group = groups.get(fixClass);
    const fixer = fixers.find((f) => f.fixClass === fixClass);
    if (group !== undefined && fixer !== undefined) results.push(...fixer.propose(group, { projectRoot: root, originalRoot, choices, consoleMethod }));
  }
  return results;
}

/** Lint is consulted about `console` only when the lint layer is on: it runs the project's ESLint configuration. */
function consoleLookupFor(options: FixSessionOptions): FixContext["consoleMethod"] {
  return options.skipLint === true ? undefined : consoleMethodLookup(options.projectRoot);
}

/**
 * The fix loop. Each round: re-plan the working tree, ask the fixers for proposals, take the
 * first one not yet tried, verify it by re-auditing a copy, and keep it only if accepted.
 *
 * - `propose`: works on a temp copy and returns one patch; the real project is never written.
 *   Fixes that remove a secret are verified but kept out of the patch (the diff would contain the secret).
 * - `apply`: edits the real project after `approve` says yes for each fix. Nothing is committed.
 */
export async function runFixSession(options: FixSessionOptions): Promise<FixSessionResult> {
  const choices = options.choices ?? new Map<string, string>();
  const workRoot = options.mode === "propose" ? copyProject(options.projectRoot) : options.projectRoot;
  const outcomes: FixOutcome[] = [];
  const decisions = new Map<string, FixDecision>();
  const skipped = new Map<string, string>();
  const notes = new Map<string, ManualNote>();
  const tried = new Set<string>();
  const touched = new Set<string>();
  const checker = makeChecker(options);
  const consoleMethod = consoleLookupFor(options);
  let error: string | undefined;
  let issuesBefore: number | undefined;
  let issuesAfter: number | undefined;
  let manualAfter: number | undefined;
  let manualBefore: number | undefined;
  let afterIsStale = false;
  const reuse = canReuseAudits(options);
  /** Issues of the current working tree when they are known without auditing (reuse only). */
  let known: AgentIssue[] | undefined;
  try {
    for (let round = 0; round < MAX_ROUNDS && acceptedCount(outcomes) < (options.maxFixes ?? Infinity); round += 1) {
      const { plan, issues } = await planRound(workRoot, known, options.projectRoot, options.scan);
      known = undefined;
      if (!plan.ok) {
        error = plan.error;
        break;
      }
      issuesBefore ??= plan.summary.total;
      manualBefore ??= plan.summary.manual;
      issuesAfter = plan.summary.total;
      manualAfter = plan.summary.manual;
      afterIsStale = false;
      decisions.clear();
      rememberManualNotes(plan.steps, notes);
      const results = collectResults(options.fixers, plan.steps, workRoot, options.projectRoot, choices, consoleMethod);
      recordNotes(results, decisions, skipped);
      const next = results.find((r): r is Extract<FixerResult, { kind: "fix" }> => r.kind === "fix" && !tried.has(r.fix.id));
      if (next === undefined) break;
      tried.add(next.fix.id);
      const handled = await handleFix(next.fix, workRoot, options, touched, reuse ? issues : undefined, checker);
      const outcome = handled.outcome;
      outcomes.push(outcome);
      if (changesWorkTree(outcome)) afterIsStale = true;
      if (reuse) known = changesWorkTree(outcome) ? handled.after : issues;
    }
    const extra = await extraPhases(workRoot, options, outcomes, touched, error, skipped, checker);
    if (extra.changed) {
      afterIsStale = true;
      known = undefined;
    }
    const testGate = error === undefined ? await testPhase(workRoot, options, outcomes, extra.suppressions, touched) : undefined;
    // Rejected batch: nothing is kept, so the counts are the ones before any fix.
    const restored = testGate?.batchRejected === true ? { total: issuesBefore, manual: manualBefore } : undefined;
    const counted = await finalCounts(workRoot, options, outcomes, { error, stale: afterIsStale, known, now: { total: issuesAfter, manual: manualAfter }, restored });
    ({ total: issuesAfter, manual: manualAfter } = counted);
    const secretFixesUncounted = counted.uncounted;
    const safe = options.mode === "propose" ? makeSafePatch(options.projectRoot, workRoot, [...touched]) : { patch: "", omitted: [] };
    return buildResult(options.mode, { outcomes, decisions, skipped, patch: safe.patch, patchOmitted: safe.omitted, notes: [...notes.values()], error, issuesBefore, issuesAfter, manualAfter, secretFixesUncounted, suppressions: extra.suppressions, ai: extra.ai, testGate });
  } finally {
    if (options.mode === "propose") removeCopy(workRoot);
  }
}

/** Issue counts of the final tree, and whether the secret fixes could not be counted into them. */
interface FinalCounts {
  total: number | undefined;
  manual: number | undefined;
  uncounted: boolean;
}

/**
 * The counts that close a session: the last plan when the tree changed since the last one (or the counts before any fix
 * when the whole batch was rejected), then, in propose mode, with the verified secret fixes replayed into them.
 */
async function finalCounts(workRoot: string, options: FixSessionOptions, outcomes: readonly FixOutcome[], state: { error: string | undefined; stale: boolean; known: AgentIssue[] | undefined; now: { total: number | undefined; manual: number | undefined }; restored: { total: number | undefined; manual: number | undefined } | undefined }): Promise<FinalCounts> {
  let { total, manual } = state.restored ?? state.now;
  if (state.stale && state.error === undefined && state.restored === undefined) {
    const last = (await planRound(workRoot, state.known, options.projectRoot, options.scan)).plan;
    ({ total, manual } = { total: last.summary.total, manual: last.summary.manual });
  }
  const withSecrets = state.error === undefined && state.restored === undefined ? await countUnappliedSecrets(workRoot, outcomes, options) : undefined;
  if (typeof withSecrets === "object") ({ total, manual } = withSecrets);
  return { total, manual, uncounted: withSecrets === "uncounted" };
}

/**
 * Propose mode keeps the fixes that remove a secret out of the temp copy (and so out of the patch), which makes the
 * copy's issue count too high. This replays them, one by one and re-proposed on the changing tree exactly as `--apply`
 * would, on a throwaway copy of the final tree and counts what is left.
 *
 * @returns The issue and manual counts after every verified secret fix, or `undefined` when a fix cannot be replayed
 */
async function countWithSecretFixes(workRoot: string, secretFixes: readonly ProposedFix[], options: FixSessionOptions): Promise<{ total: number; manual: number } | undefined> {
  const choices = options.choices ?? new Map<string, string>();
  const copy = copyProject(workRoot);
  try {
    for (const wanted of secretFixes) {
      const { plan } = await planRound(copy, undefined, options.projectRoot);
      if (!plan.ok) return undefined;
      const hit = collectResults(options.fixers, plan.steps, copy, options.projectRoot, choices).find((r) => r.kind === "fix" && r.fix.id === wanted.id);
      if (hit?.kind !== "fix") return undefined;
      applyEdits(copy, hit.fix.edits);
    }
    const { plan } = await planRound(copy, undefined, options.projectRoot, options.scan);
    return plan.ok ? { total: plan.summary.total, manual: plan.summary.manual } : undefined;
  } finally {
    removeCopy(copy);
  }
}

/**
 * The `--offer-ignore-secret` phase, run once after the fix loop on the tree the fixes left. For each finding the plan
 * calls a likely false positive it builds the one-line suppression and verifies it with the same gate as any fix (the
 * audit on a temp copy, then the user's `--verify-cmd` commands). Only apply mode writes, and only after `confirm` says yes.
 */
async function suppressPhase(workRoot: string, options: FixSessionOptions, suppress: NonNullable<FixSessionOptions["suppress"]>, skipped: Map<string, string>, checker: CommandChecker | undefined): Promise<FixOutcome[]> {
  const { plan, issues } = await planRound(workRoot, undefined, options.projectRoot, options.scan);
  if (!plan.ok || issues === undefined) return [];
  const manual = new Set(plan.steps.filter((s) => s.fixClass === "manual").map((s) => s.issueId));
  const outcomes: FixOutcome[] = [];
  for (const issue of issues) {
    if (!manual.has(issue.id) || issue.module !== "secret-guard") continue;
    const made = suppressionFor(issue, workRoot);
    if (typeof made === "string") {
      if (!made.startsWith("the plan does not call")) skipped.set(issue.id, made);
      continue;
    }
    const fix = made.fix;
    const { outcome: verification } = await verifyFixDetailed(workRoot, fix, options.verifyDeps ?? {});
    if (!verification.accepted) {
      outcomes.push({ fix, status: "rejected", note: verification.reason, verification });
      continue;
    }
    const check = checker === undefined ? undefined : await checker.check(workRoot, fix);
    if (check?.ok === false) {
      outcomes.push({ fix, status: "rejected", note: check.reason, verification: { accepted: false, reason: check.reason, stillPresent: [], introduced: [] }, commandCheck: check.summary, commandOutput: check.output });
      continue;
    }
    const lint = await lintStep(fix, workRoot, options, check?.summary);
    if (lint.rejected !== undefined) {
      outcomes.push(lint.rejected);
      continue;
    }
    const checks: FixChecks = { audit: { status: "ok" }, tsc: { status: "skipped", reason: "not run for a one-line suppression comment" }, lint: lint.layer, tests: testLayerFor(options, check?.summary) };
    if (options.mode === "propose") {
      outcomes.push({ fix, status: "verified", note: "not written: suppression needs --apply and your confirmation", verification, checks });
    } else if ((await suppress.confirm?.(fix)) === true) {
      testLayerOf(options).gate?.ensureBaseline();
      applyEdits(workRoot, fix.edits);
      lintTreeChanged(options);
      outcomes.push({ fix, status: "applied", verification, checks });
    } else {
      outcomes.push({ fix, status: "declined", note: "not confirmed", verification });
    }
  }
  return outcomes;
}

/**
 * Propose mode only: counts the issues left once the verified secret fixes (kept out of the copy) are replayed.
 *
 * @returns The counts, `"uncounted"` when a fix could not be replayed, or `undefined` when there is no such fix
 */
async function countUnappliedSecrets(workRoot: string, outcomes: readonly FixOutcome[], options: FixSessionOptions): Promise<{ total: number; manual: number } | "uncounted" | undefined> {
  const unapplied = outcomes.filter((o) => o.status === "verified" && o.fix.removesSecret).map((o) => o.fix);
  if (unapplied.length === 0) return undefined;
  return (await countWithSecretFixes(workRoot, unapplied, options)) ?? "uncounted";
}

/** What the suppression phase did: its outcomes (`undefined` when the option is off) and whether it wrote to the working tree. */
interface Suppressed {
  outcomes: FixOutcome[] | undefined;
  changed: boolean;
}

/** Runs {@link suppressPhase} when `--offer-ignore-secret` is on and the audit worked; otherwise nothing happens. */
async function maybeSuppress(workRoot: string, options: FixSessionOptions, error: string | undefined, skipped: Map<string, string>, checker: CommandChecker | undefined): Promise<Suppressed> {
  if (options.suppress === undefined) return { outcomes: undefined, changed: false };
  const outcomes = error === undefined ? await suppressPhase(workRoot, options, options.suppress, skipped, checker) : [];
  return { outcomes, changed: outcomes.some((o) => o.status === "applied") };
}

/** What the optional phases after the fix loop (suppressions, then `--ai-fix`) produced. */
interface ExtraPhases {
  suppressions: FixOutcome[] | undefined;
  ai: AiRunInfo | undefined;
  changed: boolean;
}

async function extraPhases(workRoot: string, options: FixSessionOptions, outcomes: FixOutcome[], touched: Set<string>, error: string | undefined, skipped: Map<string, string>, checker: CommandChecker | undefined): Promise<ExtraPhases> {
  const suppressed = await maybeSuppress(workRoot, options, error, skipped, checker);
  const ai = await maybeAi(workRoot, options, outcomes, touched, error);
  return { suppressions: suppressed.outcomes, ai: ai.info, changed: suppressed.changed || ai.changed };
}

/** What the AI step did: its report (`undefined` when `--ai-fix` is off) and whether it wrote to the working tree. */
interface AiRan {
  info: AiRunInfo | undefined;
  changed: boolean;
}

/** The flag flip the compiler rejected because it adds errors: the one place the AI step can help. */
function rejectedFlip(outcomes: readonly FixOutcome[]): FixOutcome | undefined {
  return outcomes.find((o) => o.status === "rejected" && o.fix.fixClass === "tsconfig-flag" && o.fix.typeCheck?.label === "noImplicitAny" && (o.note ?? "").startsWith("left manual: enabling"));
}

/**
 * The `--ai-fix` phase, run once after the fix loop. Without a rejected `noImplicitAny` flip there is nothing to do and
 * nothing is sent. The hook's proposal (flip plus annotations) goes through {@link handleFix} like any fix, with the
 * hook's test commands as a strict check; a kept one replaces the flip's "left manual" outcome, a rejected one is added
 * to the outcomes so the report shows why it was discarded.
 */
async function maybeAi(workRoot: string, options: FixSessionOptions, outcomes: FixOutcome[], touched: Set<string>, error: string | undefined): Promise<AiRan> {
  const hook = options.aiFix;
  if (hook === undefined || error !== undefined) return { info: undefined, changed: false };
  const flip = rejectedFlip(outcomes);
  if (flip === undefined) return { info: { dryRun: false, sent: false, errorsFound: 0, snippetsSent: 0, patchesProposed: 0, discarded: [], notes: ["nothing to do: no noImplicitAny change was rejected for adding errors, so nothing was sent"] }, changed: false };
  const timeoutMs = options.verifyTimeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS;
  const measure = new CommandChecker({ commands: [], timeoutMs, projectRoot: options.projectRoot });
  const proposal = await hook.propose(workRoot, flip.fix, measure);
  if (proposal.fix === undefined) return { info: proposal.info, changed: false };
  const tests = new CommandChecker({ commands: [...hook.testCommands, ...(options.verifyCommands ?? [])], timeoutMs, projectRoot: options.projectRoot, strictBaseline: true });
  const handled = await handleFix(proposal.fix, workRoot, options, touched, undefined, tests);
  const kept = handled.outcome.status === "applied" || handled.outcome.status === "verified";
  if (kept) outcomes.splice(outcomes.indexOf(flip), 1);
  outcomes.push(handled.outcome);
  if (handled.outcome.status === "rejected") proposal.info.discarded.push(`all ${proposal.info.patchesProposed} patch(es) discarded: ${handled.outcome.note ?? "verification failed"}`);
  return { info: proposal.info, changed: changesWorkTree(handled.outcome) };
}

/** Seconds with one decimal, for the cost line of the test layer. */
function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

/** What the test layer says about the fixes that passed it: the layer result put on every kept fix. */
function testsLayerOf(result: TestGateResult): LayerResult {
  if (result.state === "ok") return { status: "ok", reason: `${result.command} passed before and after the kept fixes (${result.runs} runs, ${seconds(result.durationMs)})` };
  return { status: result.state === "failed" ? "failed" : "skipped", reason: result.reason };
}

/**
 * The batch test layer, run once after every fix was decided (see {@link TestGate}). It fills the `tests` layer of every
 * kept fix. In propose mode failing tests reject the whole batch (the fixes were not tested one by one, so none can be
 * blamed): they become `rejected`, and the patch is withheld. In apply mode the files are already written, so the
 * failure is reported and the fixes stay `applied`; the caller turns it into a failing exit code.
 */
async function testPhase(workRoot: string, options: FixSessionOptions, outcomes: FixOutcome[], suppressions: readonly FixOutcome[] | undefined, touched: Set<string>): Promise<TestGateInfo> {
  const layer = testLayerOf(options);
  if (layer.gate === undefined) return { state: "skipped", reason: layer.plan.reason ?? "no test layer", runs: 0, durationMs: 0 };
  const result = await layer.gate.run(workRoot);
  const info: TestGateInfo = { state: result.state, command: result.command, runs: result.runs, durationMs: result.durationMs, timeoutMs: result.timeoutMs, ...(result.reason === undefined ? {} : { reason: result.reason }), ...(result.output === undefined ? {} : { output: result.output }) };
  const verdict = testsLayerOf(result);
  const kept = [...outcomes, ...(suppressions ?? []).filter((o) => o.status === "applied")].filter((o) => (o.status === "applied" || o.status === "verified") && o.checks !== undefined);
  // Propose mode keeps secret fixes out of the copy, so the batch run never saw them.
  const unseen: LayerResult = { status: "skipped", reason: "a secret fix is not applied to the copy the tests run on" };
  for (const o of kept) if (o.checks !== undefined) o.checks.tests = options.mode === "propose" && o.status === "verified" && o.fix.removesSecret ? unseen : verdict;
  if (result.state !== "failed" || options.mode !== "propose") return info;
  for (const o of outcomes) {
    if (o.status !== "verified") continue;
    o.status = "rejected";
    o.note = `${result.reason ?? "the tests fail"}; the batch was tested as a whole, so every kept fix is rejected`;
    if (result.output !== undefined) o.commandOutput = result.output;
  }
  touched.clear();
  info.batchRejected = true;
  return info;
}

/** The optional extra check (user commands such as a type-check); `undefined` when none were given. */
function makeChecker(options: FixSessionOptions): CommandChecker | undefined {
  const commands = options.verifyCommands;
  if (commands === undefined || commands.length === 0) return undefined;
  return new CommandChecker({ commands, timeoutMs: options.verifyTimeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS, projectRoot: options.projectRoot });
}

/** Parts of a finished session, before they are shaped into a {@link FixSessionResult}. */
interface SessionParts {
  outcomes: FixOutcome[];
  decisions: Map<string, FixDecision>;
  skipped: Map<string, string>;
  patch: string;
  patchOmitted: string[];
  error: string | undefined;
  issuesBefore: number | undefined;
  issuesAfter: number | undefined;
  manualAfter: number | undefined;
  secretFixesUncounted: boolean;
  notes: ManualNote[];
  suppressions?: FixOutcome[] | undefined;
  ai?: AiRunInfo | undefined;
  testGate?: TestGateInfo | undefined;
}

function buildResult(mode: FixMode, parts: SessionParts): FixSessionResult {
  const result: FixSessionResult = { ok: parts.error === undefined, mode, outcomes: parts.outcomes, decisions: [...parts.decisions.values()], skipped: [...parts.skipped].map(([issueId, reason]) => ({ issueId, reason })), patch: parts.patch };
  if (parts.error !== undefined) result.error = parts.error;
  if (parts.issuesBefore !== undefined) result.issuesBefore = parts.issuesBefore;
  if (parts.issuesAfter !== undefined) result.issuesAfter = parts.issuesAfter;
  if (parts.patchOmitted.length > 0) result.patchOmitted = parts.patchOmitted;
  if (parts.manualAfter !== undefined) result.manualAfter = parts.manualAfter;
  if (parts.secretFixesUncounted) result.secretFixesUncounted = true;
  if (parts.notes.length > 0) result.manualNotes = parts.notes;
  if (parts.suppressions !== undefined) result.suppressions = parts.suppressions;
  if (parts.ai !== undefined) result.ai = parts.ai;
  if (parts.testGate !== undefined) result.testGate = parts.testGate;
  return result;
}

/** Fixes that were accepted by the verification (applied, or verified in propose mode). */
function acceptedCount(outcomes: readonly FixOutcome[]): number {
  return outcomes.filter((o) => o.status === "applied" || o.status === "verified").length;
}

/** True when the fix actually changed the working tree (secret fixes are not applied in propose mode). */
function changesWorkTree(outcome: FixOutcome): boolean {
  return outcome.status === "applied" || (outcome.status === "verified" && !outcome.fix.removesSecret);
}

function recordNotes(results: readonly FixerResult[], decisions: Map<string, FixDecision>, skipped: Map<string, string>): void {
  for (const r of results) {
    if (r.kind === "decision") decisions.set(r.decision.issueId, r.decision);
    else if (r.kind === "skip") skipped.set(r.issueId, r.reason);
  }
}

/** A plan plus the raw issues behind it (`undefined` when the planner did not hand them over). */
interface RoundPlan {
  plan: AgentPlan;
  issues: AgentIssue[] | undefined;
}

/** The plan of the working tree: ranked from `known` issues when the caller can vouch for them, otherwise from a fresh audit. */
async function planRound(workRoot: string, known: AgentIssue[] | undefined, originalRoot: string, scan?: ScanFlags): Promise<RoundPlan> {
  if (known !== undefined) return { plan: planFromIssues(workRoot, known, undefined, originalRoot), issues: known };
  let captured: AgentIssue[] | undefined;
  const plan = await createPlan({ projectRoot: workRoot, originalRoot, osv: scan?.osv, docker: scan?.docker }, (issues) => {
    captured = issues;
  });
  return { plan, issues: captured };
}

/**
 * Audit reuse is only sound in propose mode (the working tree is a temp copy, so it is audited under
 * the same conditions as verification's copy and nobody else edits it) and with the real audit.
 * Apply mode audits the real project, which has `.git` that a copy lacks, so it always re-audits.
 * A plan made with the scan layer is not a baseline for the offline verification audits, so it is never reused.
 */
function canReuseAudits(options: FixSessionOptions): boolean {
  return !scanRequested(options.scan) && options.reuseAudits !== false && options.mode === "propose" && options.verifyDeps?.collect === undefined;
}

/** A fix outcome plus, when the fix was applied to the working tree, the issues verification found on the fixed copy. */
interface Handled {
  outcome: FixOutcome;
  after?: AgentIssue[] | undefined;
}

async function handleFix(fix: ProposedFix, workRoot: string, options: FixSessionOptions, touched: Set<string>, baseline: readonly AgentIssue[] | undefined, checker?: CommandChecker): Promise<Handled> {
  // Checked on the real project: its copy leaves external links out, so an edit there would look like a new file.
  const refusal = fix.edits.map((edit) => linkRefusal(options.projectRoot, edit.file)).find((reason) => reason !== undefined);
  if (refusal !== undefined) return { outcome: { fix, status: "rejected", note: refusal, verification: { accepted: false, reason: refusal, stillPresent: [], introduced: [] } } };
  const { outcome: verification, after } = await verifyFixDetailed(workRoot, fix, { ...options.verifyDeps, baseline });
  if (!verification.accepted) return { outcome: { fix, status: "rejected", note: verification.reason, verification } };
  const tsc = await typeCheckStep(fix, workRoot, options);
  if (tsc.rejected !== undefined) return { outcome: tsc.rejected };
  const check = checker === undefined ? undefined : await checker.check(workRoot, fix);
  if (check?.ok === false) {
    return { outcome: { fix, status: "rejected", note: check.reason, verification: { accepted: false, reason: check.reason, stillPresent: [], introduced: [] }, commandCheck: check.summary, commandOutput: check.output } };
  }
  const lint = await lintStep(fix, workRoot, options, check?.summary);
  if (lint.rejected !== undefined) return { outcome: lint.rejected };
  const checks: FixChecks = { audit: { status: "ok" }, tsc: tsc.layer, lint: lint.layer, tests: testLayerFor(options, check?.summary) };
  const kept = await keepFix(fix, workRoot, options, touched, verification, after);
  if (changesWorkTree(kept.outcome)) lintTreeChanged(options);
  const withChecks: Handled = { ...kept, outcome: { ...kept.outcome, ...(kept.outcome.status === "declined" ? {} : { checks }) } };
  return lint.summary === undefined ? withChecks : { ...withChecks, outcome: { ...withChecks.outcome, commandCheck: lint.summary } };
}

async function keepFix(fix: ProposedFix, workRoot: string, options: FixSessionOptions, touched: Set<string>, verification: VerifyOutcome, after: AgentIssue[] | undefined): Promise<Handled> {
  if (options.mode === "propose") {
    testLayerOf(options).gate?.ensureBaseline();
    if (fix.removesSecret) return { outcome: { fix, status: "verified", note: "removes a secret: kept out of the patch file, use apply mode", verification } };
    applyEdits(workRoot, fix.edits);
    for (const edit of fix.edits) touched.add(edit.file);
    return { outcome: { fix, status: "verified", verification }, after };
  }
  const contents = (): string => JSON.stringify(fix.edits.map((edit) => readIfExists(workRoot, edit.file) ?? null));
  const asked = contents();
  const approved = options.approve === undefined ? false : await options.approve(fix);
  if (!approved) return { outcome: { fix, status: "declined", note: "not approved", verification } };
  // A fix holds whole files: writing it over an edit made while the question was open would lose that edit.
  if (contents() !== asked) return { outcome: { fix, status: "rejected", note: "a file changed while you were answering, so nothing was written", verification } };
  testLayerOf(options).gate?.ensureBaseline();
  applyEdits(workRoot, fix.edits);
  return { outcome: { fix, status: "applied", verification } };
}
