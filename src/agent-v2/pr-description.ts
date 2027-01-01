import { sanitizeForDisplay } from "../utils/safe-output.js";
import { createPlan } from "./planner.js";
import { DEFAULT_FIXERS } from "./fix/registry.js";
import { runFixSession, type FixOutcome, type FixSessionResult } from "./fix/session.js";
import { LAYER_NAMES, auditOnlyNote, testGateLine, type LayerName } from "./fix/layers.js";
import type { Fixer } from "./fix/types.js";
import type { AgentPlan, FixClass, PlanStep, ScanFlags } from "./types.js";

/** Output of {@link buildPrDescription}: a one-line title and a markdown body. */
export interface PrDescription {
  title: string;
  body: string;
}

export interface PrDescriptionOptions {
  projectRoot: string;
  /** Answers to fixer decisions, keyed by issue id (same as `fix --choose`). */
  choices?: ReadonlyMap<string, string> | undefined;
  /** Fixers to use; defaults to the registered ones. */
  fixers?: readonly Fixer[] | undefined;
  /** Shell commands that each fix must also pass (same as `fix --verify-cmd`). */
  verifyCommands?: string[] | undefined;
  /** Time limit per verify command in milliseconds. */
  verifyTimeoutMs?: number | undefined;
  /** Opt-in scan layer for the plan (same as `--osv` / `--docker`); verification stays offline. */
  scan?: ScanFlags | undefined;
  /** Same as `fix --no-lint-gate`, `--no-tsc-gate` and `--no-test-gate`: leave that layer out (the description then says it was not checked). */
  skipLint?: boolean | undefined;
  skipTypeCheck?: boolean | undefined;
  skipTests?: boolean | undefined;
}

const MAX_LISTED = 10;

function count(steps: readonly PlanStep[], fixClass: FixClass): number {
  return steps.filter((s) => s.fixClass === fixClass).length;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function where(step: PlanStep): string {
  if (step.file === undefined) return "(no file)";
  return step.line === undefined ? step.file : `${step.file}:${step.line}`;
}

function listed(lines: readonly string[]): string[] {
  const shown = lines.slice(0, MAX_LISTED);
  if (lines.length > MAX_LISTED) shown.push(`- ...and ${lines.length - MAX_LISTED} more`);
  return shown;
}

/** One-line PR title built from what was actually fixed (counts of accepted fixes, not of reported issues). */
function buildTitle(outcomes: readonly FixOutcome[]): string {
  const accepted = outcomes.filter((o) => o.status === "verified" || o.status === "applied");
  const byClass = (c: FixClass): number => accepted.filter((o) => o.fix.fixClass === c).length;
  const parts: string[] = [];
  if (byClass("floating-promise") > 0) parts.push(`await ${plural(byClass("floating-promise"), "floating promise", "floating promises")}`);
  if (byClass("deprecated-buffer") > 0) parts.push("replace the deprecated Buffer constructor");
  if (byClass("async-effect") > 0) parts.push("make async React effects synchronous");
  if (byClass("hardcoded-secret") > 0) parts.push(`move ${plural(byClass("hardcoded-secret"), "secret", "secrets")} to env`);
  if (byClass("env-documentation") > 0) parts.push("document env variables in .env.example");
  if (byClass("env-gitignore") > 0) parts.push("ignore local .env files in .gitignore");
  if (byClass("config-engines") > 0) parts.push("declare engines.node");
  if (byClass("tsconfig-flag") > 0) parts.push("enable a tsconfig safety flag");
  return parts.length === 0 ? "fix: no accepted fixes (nothing to merge)" : `fix: ${parts.join(", ")}`;
}

function problemSection(plan: AgentPlan): string[] {
  const steps = plan.steps;
  const lines = ["## المشكلة / Problem", ""];
  if (steps.length === 0) return [...lines, "The audit reports no issues.", ""];
  lines.push(`The audit reports ${plural(steps.length, "issue", "issues")} (${plural(plan.summary.autoFixable, "auto-fixable", "auto-fixable")}):`, "");
  const promises = steps.filter((s) => s.fixClass === "floating-promise").map((s) => `- floating promise (${s.code}) at ${where(s)}`);
  const secrets = steps.filter((s) => s.fixClass === "hardcoded-secret").map((s) => `- hardcoded secret (${s.code}) at ${where(s)} (value not shown)`);
  const envs = steps.filter((s) => s.fixClass === "env-documentation").map((s) => `- ${s.title} (${s.code})${s.file === undefined ? "" : ` at ${where(s)}`}`);
  const ignores = steps.filter((s) => s.fixClass === "env-gitignore").map((s) => `- local env file not ignored by git (${s.code}) at ${where(s)} (values not shown)`);
  const configs = steps.filter((s) => s.fixClass === "config-engines" || s.fixClass === "tsconfig-flag" || s.fixClass === "deprecated-buffer" || s.fixClass === "async-effect").map((s) => `- ${s.title} (${s.code})${s.file === undefined ? "" : ` at ${where(s)}`}`);
  lines.push(...listed(promises), ...listed(secrets), ...listed(envs), ...listed(ignores), ...listed(configs));
  const manual = count(steps, "manual");
  if (manual > 0) lines.push(`- ${plural(manual, "other issue", "other issues")} that need a manual fix (not covered by this change)`);
  return [...lines, ""];
}

function solutionSection(result: FixSessionResult): string[] {
  const lines = ["## الحل / Solution", ""];
  const accepted = result.outcomes.filter((o) => o.status === "verified" || o.status === "applied");
  const inPatch = accepted.filter((o) => !o.fix.removesSecret || o.status === "applied");
  const secretOnly = accepted.filter((o) => o.fix.removesSecret && o.status === "verified");
  const rejected = result.outcomes.filter((o) => o.status === "rejected" || o.status === "declined");
  if (accepted.length === 0) lines.push("No fix passed the checks, so there is no change to merge.");
  for (const o of inPatch) lines.push(`- ${o.fix.title} (${o.fix.edits.map((e) => e.file).join(", ")})`);
  for (const o of secretOnly) {
    lines.push(`- ${o.fix.title}: accepted, but kept out of the patch file because a diff would contain the removed secret; apply it with \`muraqib-agent fix --apply\``);
    for (const w of o.fix.warnings) lines.push(`  - WARNING: ${w}`);
  }
  for (const o of rejected) lines.push(`- Not applied: ${o.fix.title} - ${o.note ?? "rejected"}`);
  for (const d of result.decisions) lines.push(`- Waiting for a decision on ${d.issueId}: ${d.question} Options: ${d.options.map((x) => x.key).join(" or ")}`);
  for (const s of result.skipped) lines.push(`- Skipped ${s.issueId}: ${s.reason}`);
  return [...lines, ""];
}

/** What one layer did across the accepted fixes: how many it judged, and the distinct reasons it did not judge the others. */
function layerLine(name: LayerName, accepted: readonly FixOutcome[]): string {
  const ran = accepted.filter((o) => o.checks?.[name].status === "ok").length;
  const reasons = [...new Set(accepted.flatMap((o) => (o.checks === undefined ? ["no check results recorded"] : o.checks[name].status !== "ok" ? [o.checks[name].reason ?? "no reason given"] : [])))];
  if (ran === accepted.length) return `- ${name}: checked, ok for ${ran} of ${accepted.length} accepted fixes`;
  if (ran === 0) return `- ${name}: NOT checked (${reasons.join("; ")})`;
  return `- ${name}: checked for ${ran} of ${accepted.length} accepted fixes; NOT checked for the rest (${reasons.join("; ")})`;
}

function testingSection(result: FixSessionResult): string[] {
  const accepted = result.outcomes.filter((o) => o.status === "verified" || o.status === "applied");
  const rejected = result.outcomes.filter((o) => o.status === "rejected").length;
  const lines = ["## الاختبار / Testing", ""];
  lines.push(`- Every fix was applied to a temporary copy of the project and the audit was re-run: ${accepted.length} accepted${auditOnlyNote(accepted.map((o) => o.checks))}, ${rejected} rejected. A fix is accepted only when its issue disappears and no new issue appears.`);
  if (result.issuesBefore !== undefined && result.issuesAfter !== undefined) {
    lines.push(`- Issues reported: ${result.issuesBefore} before, ${result.issuesAfter} after the accepted fixes${result.outcomes.some((o) => o.fix.removesSecret && o.status === "verified") ? " (secret fixes are not applied in propose mode, so they still count)" : ""}.`);
  }
  if (accepted.length > 0) {
    lines.push("- Layers that judged the accepted fixes:", ...LAYER_NAMES.map((name) => `  ${layerLine(name, accepted)}`));
  }
  if (result.testGate !== undefined) lines.push(`- ${testGateLine(result.testGate)}.`);
  const passed = [...new Set(result.outcomes.flatMap((o) => o.commandCheck?.passed ?? []))];
  const unusable = [...new Set(result.outcomes.flatMap((o) => o.commandCheck?.warnings ?? []))];
  if (passed.length > 0) lines.push(`- Commands run on the fixed copy and passed: ${passed.map((c) => `\`${c}\``).join(", ")}.`);
  for (const w of unusable) lines.push(`- ${w}`);
  const allRan = accepted.length > 0 && accepted.every((o) => LAYER_NAMES.every((name) => o.checks?.[name].status === "ok"));
  if (accepted.length > 0) lines.push(allRan ? "- The build is not run by this tool: run `npm run build` before pushing." : "- A layer marked NOT checked above did not run: run it yourself (`npm run type-check && npm run build && npm run lint && npm test`) before pushing. The build is never run by this tool.");
  return [...lines, ""];
}

/**
 * Pure formatter: turns the plan and the verification result into a PR description.
 * Contains only titles, files, lines, counts and warnings - never a secret value, and no attribution lines.
 */
export function formatPrDescription(rawPlan: AgentPlan, rawResult: FixSessionResult): PrDescription {
  const plan = sanitizeForDisplay(rawPlan);
  const result = sanitizeForDisplay(rawResult);
  if (!plan.ok || !result.ok) {
    const reason = plan.error ?? result.error ?? "the audit could not run";
    return { title: "fix: audit could not run", body: `## المشكلة / Problem\n\nThe audit failed: ${reason}\n` };
  }
  const body = [...problemSection(plan), ...solutionSection(result), ...testingSection(result)].join("\n");
  return { title: buildTitle(result.outcomes), body: `${body.trimEnd()}\n` };
}

/**
 * Runs the real verification (propose mode on a temp copy; the project is not modified) and
 * writes the PR description from its actual outcome.
 */
export async function buildPrDescription(options: PrDescriptionOptions): Promise<PrDescription> {
  const plan = await createPlan({ projectRoot: options.projectRoot, osv: options.scan?.osv, docker: options.scan?.docker });
  const result = await runFixSession({ projectRoot: options.projectRoot, mode: "propose", choices: options.choices, fixers: options.fixers ?? DEFAULT_FIXERS, verifyCommands: options.verifyCommands, verifyTimeoutMs: options.verifyTimeoutMs, scan: options.scan, skipLint: options.skipLint, skipTypeCheck: options.skipTypeCheck, skipTests: options.skipTests });
  return formatPrDescription(plan, result);
}
