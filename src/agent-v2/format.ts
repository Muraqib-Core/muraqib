import { sanitizeForDisplay } from "../utils/safe-output.js";
import type { AgentSeverity } from "../agent/types.js";
import type { AgentPlan, FixClass, PlanStep } from "./types.js";

/** What `formatPlanText` prints besides the plan itself. */
export interface PlanTextOptions {
  /** Also list `info` steps and `UNUSED_EXPORT`; by default they are only counted. */
  all?: boolean | undefined;
}

/** Code of the dead-code finding that is listed only with `--all`: it never has a file and no fixer repairs it. */
const UNUSED_EXPORT = "UNUSED_EXPORT";

function location(step: PlanStep): string {
  if (step.file === undefined) return "(no file)";
  return step.line === undefined ? step.file : `${step.file}:${step.line}`;
}

/** True when the explanation already contains the audit's advice, so printing both would say it twice. */
function explanationRepeats(step: PlanStep): boolean {
  return step.recommendation !== undefined && step.explanation !== undefined && step.explanation.includes(step.recommendation);
}

/** Steps that `plan` only counts by default: `info` severity and the unused-export finding. */
function isLowValue(step: PlanStep): boolean {
  return step.severity === "info" || step.code === UNUSED_EXPORT;
}

function countOf(steps: readonly PlanStep[], fixClass: FixClass): number {
  return steps.filter((s) => s.fixClass === fixClass).length;
}

function noun(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function severityCounts(plan: AgentPlan): Record<AgentSeverity, number> {
  if (plan.summary.bySeverity !== undefined) return plan.summary.bySeverity;
  const counts: Record<AgentSeverity, number> = { critical: 0, error: 0, warning: 0, info: 0 };
  for (const step of plan.steps) counts[step.severity] += 1;
  return counts;
}

/**
 * One line that says what the verdict is based on. The rule is the audit's own: `fail` when at least one
 * issue is `critical` or `error`; warnings and info never change it, so a project can pass with many warnings.
 */
export function verdictLine(plan: AgentPlan): string {
  const counts = severityCounts(plan);
  const blocking = counts.critical + counts.error;
  const warnings = noun(counts.warning, "warning", "warnings");
  if (blocking > 0) return `Verdict: fail - ${noun(blocking, "critical/error issue blocks", "critical/error issues block")}; warnings never block (${warnings})`;
  if (counts.warning === 0) return "Verdict: pass - no critical/error issue and no warning";
  return `Verdict: pass - no critical/error issue, but ${warnings} still ${counts.warning === 1 ? "needs" : "need"} attention`;
}

/** Plain-text plan (no colour codes), stable across runs so it can be diffed. */
export function formatPlanText(rawPlan: AgentPlan, options: PlanTextOptions = {}): string {
  const plan = sanitizeForDisplay(rawPlan);
  if (!plan.ok) return `Muraqib agent plan failed: ${plan.error ?? "audit could not run"}\n`;
  const hidden = options.all === true ? [] : plan.steps.filter(isLowValue);
  const steps = options.all === true ? plan.steps : plan.steps.filter((s) => !isLowValue(s));
  const auto = steps.filter((s) => s.autoFixable).length;
  const counts = severityCounts(plan);
  const reported = counts.critical + counts.error + counts.warning + counts.info;
  const lines = [
    `Muraqib agent plan for ${plan.projectRoot}`,
    verdictLine(plan),
    `Steps: ${steps.length} (${auto} auto-fixable, ${steps.length - auto} manual)`,
    `Fix classes: floating-promise=${countOf(steps, "floating-promise")}, deprecated-buffer=${countOf(steps, "deprecated-buffer")}, async-effect=${countOf(steps, "async-effect")}, hardcoded-secret=${countOf(steps, "hardcoded-secret")}, env-documentation=${countOf(steps, "env-documentation")}, env-gitignore=${countOf(steps, "env-gitignore")}, config-engines=${countOf(steps, "config-engines")}, tsconfig-flag=${countOf(steps, "tsconfig-flag")}, manual=${countOf(steps, "manual")}`,
  ];
  if (reported > plan.steps.length) lines.push(`Showing the first ${plan.steps.length} of ${reported} issue(s) (--max-steps)`);
  lines.push("");
  if (steps.length === 0) lines.push("Nothing to fix.");
  for (const step of steps) {
    lines.push(`${step.rank}. [${step.severity}] ${step.code} - ${step.title}`);
    lines.push(`   ${location(step)} | ${step.fixClass}${step.autoFixable ? "" : " (manual)"}`);
    lines.push(`   why: ${step.reasons.join("; ")}`);
    if (!step.autoFixable && step.detail !== undefined && step.detail !== "") lines.push(`   what: ${step.detail}`);
    if (step.recommendation !== undefined && !explanationRepeats(step)) lines.push(`   advice: ${step.recommendation}`);
    if (step.explanation !== undefined) lines.push(`   explain: ${step.explanation}`);
  }
  if (hidden.length > 0) lines.push("", `${hidden.length} info item(s) hidden (use --all)`);
  if (plan.explainer !== undefined) {
    const { mode, model, calls, cached, notice } = plan.explainer;
    lines.push("", `Explanations: ${mode} (${model}, ${calls} request(s), ${cached} from cache)`);
    if (notice !== undefined) lines.push(`Note: ${notice}`);
  }
  return `${lines.join("\n")}\n`;
}

/** Plan as pretty-printed JSON. Always complete: `--all` only changes the text. */
export function formatPlanJson(plan: AgentPlan): string {
  return `${JSON.stringify(plan, null, 2)}\n`;
}
