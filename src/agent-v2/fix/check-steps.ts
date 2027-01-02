import { existsSync } from "node:fs";
import { join } from "node:path";
import { CommandChecker, DEFAULT_VERIFY_TIMEOUT_MS, type CommandSummary } from "./command-check.js";
import { TSC_COMMAND, TSC_ENTRY } from "./fixers/tsconfig-flag.js";
import type { LayerResult } from "./layers.js";
import { LintGate, detectLinters, lintCommandFor } from "./lint-gate.js";
import type { FixOutcome, FixSessionOptions } from "./session.js";
import { DEFAULT_TEST_TIMEOUT_MS, TestGate, testGatePlan, type TestGatePlan } from "./test-gate.js";
import type { ProposedFix } from "./types.js";

/** The `--no-lint-gate` reason shown in reports. */
const LINT_OFF = "skipped with --no-lint-gate";
/** The `--no-tsc-gate` reason shown in reports. */
const TSC_OFF = "skipped with --no-tsc-gate";

/** `1 error`, `3 errors`. */
function errorsText(n: number): string {
  return `${n} ${n === 1 ? "error" : "errors"}`;
}

function rejection(fix: ProposedFix, reason: string, output?: string, summary?: CommandSummary): FixOutcome {
  return {
    fix,
    status: "rejected",
    note: reason,
    verification: { accepted: false, reason, stillPresent: [], introduced: [] },
    ...(output === undefined || output === "" ? {} : { commandOutput: output }),
    ...(summary === undefined ? {} : { commandCheck: summary }),
  };
}

/** What a check step returns: a rejected outcome (the fix is dropped) or the layer's result, plus what to show in `commandCheck`. */
export interface StepResult {
  rejected?: FixOutcome;
  layer: LayerResult;
  summary?: CommandSummary | undefined;
}

const lintGates = new WeakMap<FixSessionOptions, LintGate | null>();

/** The session's lint gate: one per session, `undefined` only when `skipLint` is set. */
function lintGateOf(options: FixSessionOptions): LintGate | undefined {
  let gate = lintGates.get(options);
  if (gate === undefined) {
    if (options.skipLint === true) gate = null;
    else {
      const script = lintCommandFor(options.projectRoot);
      const found = script === undefined ? detectLinters(options.projectRoot) : { tools: [] };
      gate = new LintGate({ script, tools: found.tools, noLinterReason: ("reason" in found ? found.reason : undefined) ?? "no linter found", timeoutMs: options.verifyTimeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS, projectRoot: options.projectRoot });
    }
    lintGates.set(options, gate);
  }
  return gate ?? undefined;
}

/**
 * The lint check of a fix that passed the other checks: a rejection when lint gets worse, otherwise the layer's result
 * and the summary to show (the command checks plus lint's own line).
 */
export async function lintStep(fix: ProposedFix, workRoot: string, options: FixSessionOptions, summary: CommandSummary | undefined): Promise<StepResult> {
  const gate = lintGateOf(options);
  if (gate === undefined) return { layer: { status: "skipped", reason: LINT_OFF }, summary };
  const verdict = await gate.check(workRoot, fix);
  if (!verdict.ok) return { rejected: rejection(fix, verdict.reason, verdict.output, summary), layer: { status: "failed", reason: verdict.reason }, summary };
  if (!verdict.ran) {
    const merged: CommandSummary | undefined = verdict.note === undefined ? summary : { passed: [...(summary?.passed ?? [])], warnings: [...(summary?.warnings ?? []), verdict.note] };
    return { layer: { status: "skipped", reason: verdict.reason }, summary: merged };
  }
  return { layer: { status: "ok", reason: verdict.label }, summary: { passed: [...(summary?.passed ?? []), verdict.label], warnings: [...(summary?.warnings ?? [])] } };
}

/** Tells the lint gate its baseline is stale once a fix changed the working tree. */
export function lintTreeChanged(options: FixSessionOptions): void {
  lintGateOf(options)?.invalidate();
}

/** Why the project's own compiler cannot be used (no `tsconfig.json`, TypeScript not installed), or `undefined` when it can. */
export function typeCheckUnavailable(projectRoot: string): string | undefined {
  if (!existsSync(join(projectRoot, "tsconfig.json"))) return "no tsconfig.json";
  if (!existsSync(join(projectRoot, TSC_ENTRY))) return "typescript is not installed in node_modules";
  return undefined;
}

/**
 * The compiler check of ANY fix: `tsc --noEmit` before and after on a copy (the same copy-and-link machinery as
 * `--verify-cmd`, through {@link CommandChecker.countErrors}). A fix that adds errors is rejected; a project that already
 * has errors is fine as long as the count does not go up. A compiler that cannot be measured is a skipped layer, never a
 * rejection. A fix with its own {@link ProposedFix.typeCheck} (the tsconfig flag flips) is judged by that check, always.
 */
export async function typeCheckStep(fix: ProposedFix, workRoot: string, options: FixSessionOptions): Promise<StepResult> {
  const timeoutMs = options.verifyTimeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS;
  const checker = new CommandChecker({ commands: [], timeoutMs, projectRoot: options.projectRoot });
  if (fix.typeCheck !== undefined) {
    const own = await ownTypeCheck(fix, fix.typeCheck, workRoot, checker);
    return own === undefined ? { layer: { status: "ok", reason: `${fix.typeCheck.label}: no new errors` } } : { rejected: own, layer: { status: "failed", reason: own.note } };
  }
  if (options.skipTypeCheck === true) return { layer: { status: "skipped", reason: TSC_OFF } };
  const unavailable = typeCheckUnavailable(options.projectRoot);
  if (unavailable !== undefined) return { layer: { status: "skipped", reason: unavailable } };
  const counted = await checker.countErrors(workRoot, fix, TSC_COMMAND);
  if (!counted.ok) return { layer: { status: "skipped", reason: `tsc could not be measured: ${counted.reason}` } };
  if (counted.stopped !== undefined) {
    const stopped = `tsc: the fix stops the compiler before it checks types (${counted.stopped})`;
    return { rejected: rejection(fix, stopped, counted.output), layer: { status: "failed", reason: stopped } };
  }
  if (counted.after <= counted.before) return { layer: { status: "ok", reason: `${errorsText(counted.before)} before, ${errorsText(counted.after)} after` } };
  const reason = `tsc: the fix adds ${errorsText(counted.after - counted.before)} (${errorsText(counted.before)} before, ${errorsText(counted.after)} after)`;
  return { rejected: rejection(fix, reason, counted.output), layer: { status: "failed", reason } };
}

/** Runs a fix's own compiler check (see {@link ProposedFix.typeCheck}); a rejected outcome ("left manual") or `undefined` when the fix is fine. */
async function ownTypeCheck(fix: ProposedFix, spec: NonNullable<ProposedFix["typeCheck"]>, workRoot: string, checker: CommandChecker): Promise<FixOutcome | undefined> {
  const counted = await checker.countErrors(workRoot, fix, spec.command);
  if (!counted.ok) return rejection(fix, `left manual: ${spec.label} could not be tried (${counted.reason})`);
  if (counted.stopped !== undefined) return rejection(fix, `left manual: enabling ${spec.label} stops the compiler before it checks types (${counted.stopped})`, counted.output);
  if (counted.after <= counted.before) return undefined;
  const added = counted.after - counted.before;
  return rejection(fix, `left manual: enabling ${spec.label} adds ${errorsText(added)} (tsc: ${errorsText(counted.before)} before, ${errorsText(counted.after)} after)`, counted.output);
}

/** The session's test layer: its plan and, when it has a command, the gate that runs it. */
export interface TestLayer {
  plan: TestGatePlan;
  gate?: TestGate;
  timeoutMs: number;
}

const testLayers = new WeakMap<FixSessionOptions, TestLayer>();

/** The session's test layer, decided once from the options and the project. */
export function testLayerOf(options: FixSessionOptions): TestLayer {
  let layer = testLayers.get(options);
  if (layer === undefined) {
    const plan = testGatePlan(options.projectRoot, options.verifyCommands ?? [], options.skipTests === true);
    const timeoutMs = options.verifyTimeoutMs ?? DEFAULT_TEST_TIMEOUT_MS;
    layer = { plan, timeoutMs, ...(plan.command === undefined ? {} : { gate: new TestGate({ command: plan.command, timeoutMs, projectRoot: options.projectRoot }) }) };
    testLayers.set(options, layer);
  }
  return layer;
}

/** The test layer a fix gets before the batch ran: covered per fix by `--verify-cmd`, or waiting for the batch, or skipped with the reason. */
export function testLayerFor(options: FixSessionOptions, summary: CommandSummary | undefined): LayerResult {
  const layer = testLayerOf(options);
  if (layer.gate !== undefined) return { status: "skipped", reason: "pending: the batch of kept fixes is tested once at the end" };
  const commands = options.verifyCommands ?? [];
  if (commands.length > 0) {
    const passed = commands.filter((c) => summary?.passed.includes(c) === true);
    if (passed.length === commands.length) return { status: "ok", reason: `--verify-cmd: ${passed.join("; ")}` };
    return { status: "skipped", reason: `--verify-cmd did not judge this fix (${(summary?.warnings ?? []).join("; ") || "a command was unusable"})` };
  }
  return { status: "skipped", reason: layer.plan.reason ?? "no test layer" };
}
