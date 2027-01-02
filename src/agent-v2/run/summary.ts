import type { AgentIssue, AgentSeverity } from "../../agent/types.js";
import { ENVIRONMENT_DEPENDENT_MODULES, stableKey } from "../fix/verify.js";
import type { FixOutcome, FixSessionResult } from "../fix/session.js";
import { checksLine } from "../fix/layers.js";
import type { Fixer } from "../fix/types.js";
import type { AgentPlan, PlanStep } from "../types.js";

/** Severities in the order every summary prints them. */
export const SEVERITIES: readonly AgentSeverity[] = ["critical", "error", "warning", "info"];

/** Code of the dead-code finding that, like `info` steps, is only counted unless `--all` is given. */
const UNUSED_EXPORT = "UNUSED_EXPORT";

/** Longest list of manual items printed in the terminal; the report has them all. */
export const MAX_LISTED = 10;

/** Issue counts by severity, taken from the plan summary (counted before any cut) or from its steps. */
export function severityCounts(plan: AgentPlan): Record<AgentSeverity, number> {
  if (plan.summary.bySeverity !== undefined) return plan.summary.bySeverity;
  const counts: Record<AgentSeverity, number> = { critical: 0, error: 0, warning: 0, info: 0 };
  for (const step of plan.steps) counts[step.severity] += 1;
  return counts;
}

/** `critical 0, error 1, warning 5, info 2`. */
export function severityLine(counts: Record<AgentSeverity, number>): string {
  return SEVERITIES.map((s) => `${s} ${counts[s]}`).join(", ");
}

/** True for the steps `plan` only counts by default. */
export function isLowValue(step: PlanStep): boolean {
  return step.severity === "info" || step.code === UNUSED_EXPORT;
}

/** The compact plan `run` prints first: counts by severity, fixable against manual, hidden info items; every step with `all`. */
export function planBrief(plan: AgentPlan, all: boolean): string[] {
  const shown = all ? plan.steps : plan.steps.filter((s) => !isLowValue(s));
  const hidden = plan.steps.length - shown.length;
  const auto = shown.filter((s) => s.autoFixable).length;
  const lines = [`Issues: ${plan.summary.total} (${severityLine(severityCounts(plan))})`, `Fixable by the agent: ${auto}   Manual: ${shown.length - auto}${hidden > 0 ? `   (${hidden} info item(s) hidden, use --all)` : ""}`];
  if (all) for (const s of shown) lines.push(`  [${s.severity}] ${s.code} ${s.file === undefined ? "(no file)" : `${s.file}${s.line === undefined ? "" : `:${s.line}`}`} (${s.fixClass})`);
  return lines;
}

/** A short warning about what a fix changes at run time, or `undefined` for a fix that only touches documentation or ignore files. */
export function behaviorNote(outcome: FixOutcome): string | undefined {
  const { fixClass, title } = outcome.fix;
  if (fixClass === "hardcoded-secret") return "the code now reads process.env at run time: set the variable where the app runs, or it gets undefined; rotate the old secret";
  if (fixClass === "async-effect") return "an error thrown inside the effect is now logged to the console instead of being an unhandled rejection";
  if (title.includes(".catch()")) return "an error is now logged with console.error instead of staying unhandled, so a script no longer exits with an error code because of it";
  if (fixClass === "floating-promise") return "the call is now awaited: a failure throws inside the async function instead of being lost";
  if (fixClass === "env-gitignore") return "only stops git from adding the file; it does not untrack a file git already has";
  return undefined;
}

/** One line per fix: what changes and where, then the behaviour note when there is one. */
export function fixLines(outcome: FixOutcome): string[] {
  const files = [...new Set(outcome.fix.edits.map((e) => e.file))].join(", ");
  const note = behaviorNote(outcome);
  return [`  - ${outcome.fix.title} [${files}]`, ...(outcome.checks === undefined ? [] : [`      ${checksLine(outcome.checks)}`]), ...(note === undefined ? [] : [`      note: ${note}`])];
}

/**
 * Issues that exist after the fixes and did not exist before, compared the way the verification gate compares them
 * (same stable key, a count per key that never goes up, machine-dependent modules left out). `before` and `after`
 * are both audits of the same real project folder.
 *
 * @param before - Issues before any fix
 * @param after - Issues of the project after the fixes were applied
 * @param root - The project root both audits were made on
 * @returns The new issues (empty when the fixes introduced nothing)
 */
export function newIssues(before: readonly AgentIssue[], after: readonly AgentIssue[], root: string): AgentIssue[] {
  const count = (issues: readonly AgentIssue[]): Map<string, number> => {
    const counts = new Map<string, number>();
    for (const issue of issues) {
      if (ENVIRONMENT_DEPENDENT_MODULES.has(issue.module)) continue;
      const key = stableKey(issue, root);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  };
  const had = count(before);
  const seen = new Map<string, number>();
  return after.filter((issue) => {
    if (ENVIRONMENT_DEPENDENT_MODULES.has(issue.module)) return false;
    const key = stableKey(issue, root);
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return n > (had.get(key) ?? 0);
  });
}

/** A manual step and the reason or advice to show next to it. */
export interface LeftItem {
  file?: string | undefined;
  code: string;
  severity: AgentSeverity;
  note: string;
}

const MANUAL_PREFIX = "needs manual fix: ";

/** Manual steps of a plan, each with the reason the planner gave, else the audit's advice. Those without either are left out (counted by the caller). */
export function leftForYou(plan: AgentPlan): { listed: LeftItem[]; unexplained: number } {
  const listed: LeftItem[] = [];
  let unexplained = 0;
  for (const step of plan.steps.filter((s) => !s.autoFixable && !isLowValue(s))) {
    const reason = step.reasons.find((r) => r.startsWith(MANUAL_PREFIX))?.slice(MANUAL_PREFIX.length) ?? step.recommendation;
    if (reason === undefined) unexplained += 1;
    else listed.push({ file: step.file, code: step.code, severity: step.severity, note: reason });
  }
  return { listed, unexplained };
}

/** Rotation advice for the fixes that moved a secret: the warnings the fixer attached (never a value). */
export function secretAdvice(result: FixSessionResult): string[] {
  const advice = result.outcomes.filter((o) => (o.status === "applied" || o.status === "verified") && o.fix.removesSecret).flatMap((o) => o.fix.warnings);
  return [...new Set(advice)];
}

/**
 * Wraps `fixers` so only issues of the given modules (a part of a name works, as in `plan --module`) are fixed: the
 * wrapped `propose` never sees a step of another module, so those issues are left alone. The planner still lists them.
 */
export function onlyModules(fixers: readonly Fixer[], modules: readonly string[]): readonly Fixer[] {
  if (modules.length === 0) return fixers;
  const wanted = modules.map((m) => m.trim().toLowerCase());
  const inScope = (module: string): boolean => wanted.some((w) => module.toLowerCase().includes(w));
  return fixers.map((fixer): Fixer => ({
    fixClass: fixer.fixClass,
    handles: (issue) => inScope(issue.module) && fixer.handles(issue),
    ...(fixer.screen === undefined ? {} : { screen: fixer.screen.bind(fixer) }),
    propose: (steps, context) => fixer.propose(steps.filter((step) => inScope(step.module)), context),
  }));
}
