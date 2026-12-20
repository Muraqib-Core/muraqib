/**
 * @file src/ai/model-config.ts
 * @description The ONE place that decides which Gemini model Muraqib asks, for every AI feature
 * (`audit --ai-advisory`, `muraqib-agent --explain`, `muraqib-agent --ai-fix`).
 *
 * Why a list and not one name: Google retires named models, and a retired model answers HTTP 404 even while it is
 * still listed. The default is an alias Google moves forward, but real keys have been seen to get 404 on it too.
 * So the names below are only a first guess: when they all answer 404, `withModelFallback` asks the key's live model
 * list (see `model-discovery.ts`) and uses a model the key can really call.
 */

/** Main environment variable that names the model, for example `gemini-2.5-flash`. */
export const MODEL_ENV = "MURAQIB_AI_MODEL" as const;
/** Older name of {@link MODEL_ENV}, still honoured. {@link MODEL_ENV} wins when both are set. */
export const MODEL_ENV_ALIAS = "MURAQIB_AGENT_MODEL" as const;

/**
 * Default model: an alias that Google keeps pointing at a current model.
 * UNVERIFIED: whether this alias exists for a given key cannot be checked offline; a 404 moves on to {@link FALLBACK_MODELS}.
 */
export const GEMINI_MODEL = "gemini-flash-lite-latest" as const;

/**
 * Models tried, in this order, when the default answers HTTP 404 (retired, or not available to the key).
 *
 * `gemini-2.5-flash` is deliberately absent: the one recorded real-key run (src/agent-v2/EVALUATION.md) got HTTP 404 for it.
 *
 * UNVERIFIED GUESSES: these names are NOT checked against Google's live model list (the test suite has no network and
 * no real key). They may be retired or unavailable to your key. A 404 on all of them is reported, never hidden; set
 * {@link MODEL_ENV} to a model your key can use instead.
 */
export const FALLBACK_MODELS: readonly string[] = ["gemini-flash-latest", "gemini-3.5-flash"];

const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** The model the user chose with {@link MODEL_ENV} (or its alias) when it looks like a model name, else undefined. */
function explicitModel(env: NodeJS.ProcessEnv): string | undefined {
  for (const name of [MODEL_ENV, MODEL_ENV_ALIAS]) {
    const value = env[name]?.trim();
    if (value !== undefined && MODEL_NAME.test(value)) return value;
  }
  return undefined;
}

function explicitModelFrom(env: NodeJS.ProcessEnv, explicit?: string): string | undefined {
  return explicit !== undefined && MODEL_NAME.test(explicit) ? explicit : explicitModel(env);
}

/** The first model to ask: the user's choice, else {@link GEMINI_MODEL}. */
export function resolveModel(env: NodeJS.ProcessEnv = process.env): string {
  return explicitModel(env) ?? GEMINI_MODEL;
}

/**
 * The models to try for one request. A model the user named (env var, or `explicit` from code) is the only candidate:
 * a different model is never used silently. Otherwise the default followed by {@link FALLBACK_MODELS}.
 */
export function modelCandidates(env: NodeJS.ProcessEnv = process.env, explicit?: string): string[] {
  const chosen = explicitModelFrom(env, explicit);
  return chosen !== undefined ? [chosen] : [GEMINI_MODEL, ...FALLBACK_MODELS];
}

/** How to choose another model, shown whenever a model answers 404. Never contains a key. */
export const MODEL_HELP =
  `set ${MODEL_ENV} to a model your key can use (bash: export ${MODEL_ENV}=<model>; PowerShell: $env:${MODEL_ENV} = "<model>"; ${MODEL_ENV_ALIAS} is the older name; "If it says fallback" in src/agent-v2/README.md has the steps)`;

/** True for a model-not-found answer (HTTP 404, `NOT_FOUND`). */
export function isModelNotFound(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { status, message } = error as { status?: unknown; message?: unknown };
  return status === 404 || /\b404\b|NOT_FOUND/.test(String(message ?? ""));
}

/** Thrown by {@link withModelFallback} when every candidate answered 404. */
export class ModelNotFoundError extends Error {
  /** Models that answered 404, in the order they were tried. */
  readonly tried: readonly string[];
  /** True when the live model list was asked (and gave nothing usable). */
  readonly discoveryTried: boolean;
  constructor(tried: readonly string[], discoveryTried = false) {
    super(
      `no model answered: ${tried.join(", ")} returned HTTP 404 (model not found).` +
        (discoveryTried ? " The live model list of your key was asked too and gave no usable model." : "") +
        ` Run "muraqib ai doctor" to see which models your key can use. ${MODEL_HELP}`
    );
    this.name = "ModelNotFoundError";
    this.tried = tried;
    this.discoveryTried = discoveryTried;
  }
}

/** Thrown by {@link withModelFallback} for any failure other than a 404; keeps the model that was being asked. */
export class ModelRequestError extends Error {
  /** The model that was being asked when the request failed. */
  readonly model: string;
  /** The original error. */
  override readonly cause: unknown;
  constructor(model: string, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = "ModelRequestError";
    this.model = model;
    this.cause = cause;
  }
}

/** What {@link withModelFallback} returns. */
export interface FallbackOutcome<T> {
  value: T;
  /** The model that answered. */
  model: string;
  /** Models that answered 404 before it. */
  skipped: string[];
  /** True when the model came from the live model list (or its cache) instead of the built-in names. */
  discovered: boolean;
}

/** Options of {@link withModelFallback}. */
export interface FallbackOptions {
  env?: NodeJS.ProcessEnv | undefined;
  /** A model chosen in code; like the env var it is the only one asked. */
  explicit?: string | undefined;
  /** The user's key. When given (and no model was named), a 404 on every built-in name triggers model discovery. */
  apiKey?: string | undefined;
  /** Replaces the real `models.list` call; for tests. */
  lister?: ((apiKey: string) => Promise<{ name: string; actions: readonly string[] }[]>) | undefined;
}

/**
 * Runs `run(model)` for each candidate in turn. Only a 404 moves on to the next candidate; any other failure stops at
 * once (a rate limit or a bad key will not be fixed by another model).
 *
 * Discovery: with `apiKey` and no model named by the user, a still-fresh cached discovered model is tried first; when
 * every built-in name has answered 404, the live model list of the key is read (`models.list`), the best
 * `generateContent` model (prefer `flash`, `-latest`) is tried and the choice is cached for 24 hours. A model named
 * through {@link MODEL_ENV} (or `explicit`) is the only one asked and never triggers discovery.
 *
 * @throws ModelNotFoundError when every candidate answered 404
 * @throws ModelRequestError for any other failure, carrying the model that was being asked
 */
export async function withModelFallback<T>(
  run: (model: string) => Promise<T>,
  options: FallbackOptions = {}
): Promise<FallbackOutcome<T>> {
  const env = options.env ?? process.env;
  const named = modelCandidates(env, options.explicit);
  const userChose = explicitModelFrom(env, options.explicit) !== undefined;
  const discovery = !userChose && options.apiKey !== undefined ? await import("./model-discovery.js") : undefined;
  const cached = discovery?.readDiscoveryCache(env) ?? [];
  const skipped: string[] = [];

  const attempt = async (model: string, discovered: boolean): Promise<FallbackOutcome<T> | undefined> => {
    try {
      return { value: await run(model), model, skipped, discovered };
    } catch (error) {
      if (!isModelNotFound(error)) throw new ModelRequestError(model, error);
      skipped.push(model);
      if (discovered) discovery?.clearDiscoveryCache(env);
      return undefined;
    }
  };

  for (const model of cached) {
    const done = await attempt(model, true);
    if (done !== undefined) return done;
  }
  for (const model of named) {
    if (skipped.includes(model)) continue;
    const done = await attempt(model, false);
    if (done !== undefined) return done;
  }
  if (discovery !== undefined && options.apiKey !== undefined) {
    for (const model of await discovery.discoverModels(options.apiKey, env, options.lister)) {
      if (skipped.includes(model)) continue;
      const done = await attempt(model, true);
      if (done !== undefined) return done;
    }
  }
  throw new ModelNotFoundError(skipped, discovery !== undefined);
}
