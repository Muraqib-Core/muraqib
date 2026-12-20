/**
 * @file src/ai/model-errors.ts
 * @description Leaf module (imports nothing from `src/ai`): the model environment variables, the "how to choose another
 * model" text and the two errors of the model fallback. It exists so `gemini-client.ts` and `gemini-errors.ts` can use
 * them without importing `model-config.ts`, which loads `model-discovery.ts`, which loads `gemini-client.ts`.
 */

/** Main environment variable that names the model, for example `gemini-2.5-flash`. */
export const MODEL_ENV = "MURAQIB_AI_MODEL" as const;
/** Older name of {@link MODEL_ENV}, still honoured. {@link MODEL_ENV} wins when both are set. */
export const MODEL_ENV_ALIAS = "MURAQIB_AGENT_MODEL" as const;

/** How to choose another model, shown whenever a model answers 404. Never contains a key. */
export const MODEL_HELP =
  `set ${MODEL_ENV} to a model your key can use (bash: export ${MODEL_ENV}=<model>; PowerShell: $env:${MODEL_ENV} = "<model>"; ${MODEL_ENV_ALIAS} is the older name; "If it says fallback" in src/agent-v2/README.md has the steps)`;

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

