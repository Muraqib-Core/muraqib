/**
 * `src/agent-v2` (command `muraqib-agent`): the planner and the verified fixers. It detects nothing itself.
 *
 * The only source of issues is the v1 audit, read through `runAuditForAgent` (`src/agent`). From that
 * report this module
 *  - plans: ranks the issues deterministically (`createPlan`, offline, no LLM);
 *  - fixes: one fixer per fix class edits the text the report points at, and every fix is kept only
 *    if a re-audit of a temporary copy shows the issue gone and no new issue (`runFixSession`);
 *  - explains: optional, redacted explanations (`explainPlan`);
 *  - closes the loop: a PR description from the real verification result (`buildPrDescription`).
 *
 * A problem v1 does not report is not seen here, and a new kind of detection belongs in a v1 guard.
 *
 * @module agent-v2
 */
export * from "./types.js";
export { createPlan, rankIssues, classifyIssue } from "./planner.js";
export { runAgent, type AgentPhase, type AgentRunResult } from "./loop.js";
export { formatPlanText, formatPlanJson } from "./format.js";
export { runAgentCli } from "./cli.js";
export { runFixSession, type FixSessionOptions, type FixSessionResult, type FixOutcome } from "./fix/session.js";
export { verifyFix, stableKey } from "./fix/verify.js";
export type { Fixer, ProposedFix, FixerResult, FixDecision, FileEdit, FixContext } from "./fix/types.js";
export { runFixCli } from "./fix-cli.js";
export { explainPlan, type ExplainOptions, type ExplainDeps } from "./explain/explainer.js";
export { buildPrDescription, formatPrDescription, type PrDescription, type PrDescriptionOptions } from "./pr-description.js";
export { runPrDescriptionCli } from "./pr-description-cli.js";
export { runEvaluation, type EvaluationResult } from "./eval/run.js";
export { runEvalCli } from "./eval-cli.js";
