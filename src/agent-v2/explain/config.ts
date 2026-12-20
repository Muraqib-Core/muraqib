/**
 * Single central configuration for the optional Gemini explainer.
 * Everything that costs quota or controls what is sent lives here.
 */

/**
 * The model list lives in one place, `src/ai/model-config.ts`, shared with `audit --ai-advisory`.
 * These re-exports keep the names the agent code already uses.
 */
export { FALLBACK_MODELS, GEMINI_MODEL, resolveModel } from "../../ai/model-config.js";
export { MODEL_ENV, MODEL_ENV_ALIAS } from "../../ai/model-errors.js";
export { modelCandidates as candidateModels } from "../../ai/model-config.js";

/** How many of the top-ranked plan steps are explained per run (one batched call). */
export const DEFAULT_EXPLAIN_TOP = 10;
/** Largest value accepted for the number of steps explained per run. */
export const MAX_EXPLAIN_TOP = 25;

/** Hard ceiling on API requests per run, retries included. */
export const DEFAULT_MAX_CALLS = 3;
/** Retries after an HTTP 429 (so at most 1 + 2 requests with the default ceiling). */
export const DEFAULT_MAX_RETRIES = 2;
/** First back-off delay in ms; doubles on every retry. */
export const RETRY_BASE_DELAY_MS = 1000;

/** Longest explanation kept per step, in characters. */
export const MAX_EXPLANATION_LENGTH = 400;
/** Cap on the number of cached explanations on disk. */
export const MAX_CACHE_ENTRIES = 500;
/** Override of the cache folder (tests, CI). */
export const CACHE_DIR_ENV = "MURAQIB_AGENT_CACHE_DIR" as const;

/** Languages the explainer can answer in: English or Arabic. */
export type ExplainLang = "en" | "ar";
/** Language used when none is requested. */
export const DEFAULT_LANG: ExplainLang = "en";
