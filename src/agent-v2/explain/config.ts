/**
 * Single central configuration for the optional Gemini explainer.
 * Everything that costs quota or controls what is sent lives here.
 */

/**
 * Default model. It is an alias that Google keeps pointing at a current model, because named models
 * get retired (a retired model answers HTTP 404 even while it is still listed). Change the default here;
 * to try another model without editing code, set the environment variable named by {@link MODEL_ENV}.
 */
export const GEMINI_MODEL = "gemini-flash-lite-latest" as const;
/** Optional override of the model, for example `gemini-3.5-flash`. */
export const MODEL_ENV = "MURAQIB_AGENT_MODEL" as const;

const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** The model to use: the {@link MODEL_ENV} override when it looks like a model name, else {@link GEMINI_MODEL}. */
export function resolveModel(env: NodeJS.ProcessEnv = process.env): string {
  const value = env[MODEL_ENV]?.trim();
  return value !== undefined && MODEL_NAME.test(value) ? value : GEMINI_MODEL;
}

/**
 * Models tried, in this order, when the default answers HTTP 404 (retired or not available to the key). Only used for the
 * features that ask for patches; a model the user names with {@link MODEL_ENV} is never replaced. These names are NOT
 * checked against Google's live list by the test suite (no network): a 404 on all of them is reported, never hidden.
 */
export const FALLBACK_MODELS: readonly string[] = ["gemini-flash-latest", "gemini-3.5-flash"];

/**
 * The models to try for one request. An explicit {@link MODEL_ENV} choice is the only candidate (the user decided, so a
 * different model is never used silently); otherwise the default followed by {@link FALLBACK_MODELS}.
 */
export function candidateModels(env: NodeJS.ProcessEnv = process.env): string[] {
  const value = env[MODEL_ENV]?.trim();
  if (value !== undefined && MODEL_NAME.test(value)) return [value];
  return [GEMINI_MODEL, ...FALLBACK_MODELS];
}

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
