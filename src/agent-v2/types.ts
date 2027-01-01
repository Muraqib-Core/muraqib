import type { AgentSeverity } from "../agent/types.js";

/**
 * Types for the agent-v2 planner. The plan is a deterministic, LLM-free ordering of the issues
 * reported by the v1 audit (`runAuditForAgent`).
 */

/** Schema version stamped on every {@link AgentPlan}. */
export const AGENT_PLAN_SCHEMA_VERSION = "1.0" as const;

/**
 * The fix classes agent-v2 knows how to repair. Anything else is `manual`.
 * - `deprecated-buffer`: `Buffer()` / `new Buffer()` with a literal argument.
 * - `async-effect`: an `async` React effect callback that returns nothing.
 * - `floating-promise`: a promise is created but never awaited / handled.
 * - `hardcoded-secret`: a secret literal in source that should move to an environment variable.
 * - `env-documentation`: environment variables used but not documented in `.env.example`.
 * - `env-gitignore`: an untracked `.env`-style file with real values that `.gitignore` does not list.
 * - `config-engines`: `package.json` without `engines.node` (`CONFIG_UNSAFE_SETTING`, setting `engines.node`).
 * - `tsconfig-flag`: a `tsconfig.json` compiler flag turned off (`noImplicitAny`), flipped only when `tsc --noEmit` shows no new errors.
 */
export type FixClass = "floating-promise" | "deprecated-buffer" | "async-effect" | "hardcoded-secret" | "env-documentation" | "env-gitignore" | "config-engines" | "tsconfig-flag" | "manual";

/** One ordered step of the plan. Never carries a secret value - only where the secret lives. */
export interface PlanStep {
  /** 1-based position in the plan. */
  rank: number;
  /** Fingerprint of the underlying v1 issue (`AgentIssue.id`). */
  issueId: string;
  module: string;
  code: string;
  severity: AgentSeverity;
  title: string;
  fixClass: FixClass;
  /** True when agent-v2 has a fixer for this fix class (not "manual"). */
  autoFixable: boolean;
  file?: string;
  line?: number;
  /** Human-readable reasons behind the rank, in the order the rules were applied. */
  reasons: string[];
  /** Redacted, secret-free description of the issue; this is the only issue text ever sent to an LLM. */
  detail?: string;
  /** The audit's own advice for the issue (for example "keep the callback synchronous" or an upgrade target), redacted. Set for manual steps and for every `scan` module issue; a step a fixer repairs does not need it. */
  recommendation?: string;
  /** Set only by `--explain`: LLM or built-in explanation of the step. */
  explanation?: string;
}

/** How the explanations were produced. `fallback` = built-in templates, no LLM output used. */
export interface ExplainerInfo {
  mode: "llm" | "cached" | "fallback";
  model: string;
  /** API requests made this run, retries included. */
  calls: number;
  /** Explanations served from the disk cache. */
  cached: number;
  notice?: string;
}

/** The deterministic, ordered repair plan produced by the planner. */
export interface AgentPlan {
  schemaVersion: typeof AGENT_PLAN_SCHEMA_VERSION;
  projectRoot: string;
  /** Mirrors the v1 verdict of the underlying audit. */
  verdict: "pass" | "fail";
  /** False when the underlying audit could not run. */
  ok: boolean;
  error?: string;
  summary: {
    total: number;
    autoFixable: number;
    manual: number;
    byFixClass: Record<FixClass, number>;
    /** Issues the audit reported, by severity, counted before `--max-steps` cuts the list. The verdict is based on these. */
    bySeverity?: Record<AgentSeverity, number>;
  };
  steps: PlanStep[];
  /** Present only when explanations were requested. */
  explainer?: ExplainerInfo;
  /**
   * Set by `muraqib-agent plan --json` (additive, `schemaVersion` stays "1.0"): which verification layers `fix` would be able
   * to use on this project, so a reader knows what a kept fix will have been checked by.
   */
  verification?: Record<"audit" | "tsc" | "lint" | "tests", { available: boolean; via?: string; reason?: string }>;
}

/**
 * Opt-in network checks of the v1 scan layer (dependency advisories, Docker). Both are off by
 * default. Either one switches the whole scan layer on; its issues are always `manual`.
 */
export interface ScanFlags {
  osv?: boolean | undefined;
  docker?: boolean | undefined;
}

/** True when any scan-layer check was requested. */
export function scanRequested(scan: ScanFlags | undefined): boolean {
  return scan?.osv === true || scan?.docker === true;
}

/** Options accepted by the planner. */
export interface PlanOptions extends ScanFlags {
  projectRoot?: string | undefined;
  /** Module filters passed through to the v1 audit. */
  modules?: string[] | undefined;
  /** Cap on planned steps; the rest are dropped after ranking. */
  maxSteps?: number | undefined;
  /**
   * The real project when `projectRoot` is a temporary copy (the copy has no `.git`). Fixers that need git
   * (see {@link Fixer.screen}) ask it there. Defaults to `projectRoot`.
   */
  originalRoot?: string | undefined;
}
