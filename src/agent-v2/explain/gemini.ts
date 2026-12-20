import { createGeminiClient } from "../../ai/gemini-client.js";
import { describeGeminiError } from "../../ai/gemini-errors.js";
import { withModelFallback } from "../../ai/model-config.js";
import { ModelRequestError } from "../../ai/model-errors.js";

/** The one capability the explainer needs from an LLM; tests replace it with a mock. */
export interface TextGenerator {
  /**
   * Sends one prompt to the model.
   *
   * @param request - System instruction and user prompt
   * @returns The raw model text (empty string when the model returned none)
   */
  generate(request: { system: string; prompt: string }): Promise<string>;
}

export { isModelNotFound } from "../../ai/model-config.js";
export { MODEL_HELP } from "../../ai/model-errors.js";

/** True for a rate-limit / quota error (HTTP 429, `RESOURCE_EXHAUSTED`). */
export function isRateLimitError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const status = (error as { status?: unknown }).status;
  if (status === 429) return true;
  const message = String((error as { message?: unknown }).message ?? "");
  return /\b429\b|RESOURCE_EXHAUSTED/i.test(message);
}

/** True for a temporary server-side condition worth retrying: rate limit (429) or unavailable/overloaded (503). */
export function isTransientError(error: unknown): boolean {
  if (isRateLimitError(error)) return true;
  if (typeof error !== "object" || error === null) return false;
  const { status, message } = error as { status?: unknown; message?: unknown };
  return status === 503 || /\b503\b|UNAVAILABLE/.test(String(message ?? ""));
}

/** Short label of a transient error for the user-facing note. */
export function transientLabel(error: unknown): string {
  return isRateLimitError(error) ? "rate limit (429)" : "unavailable (503)";
}

export { describeGeminiError };

/**
 * Builds the real Gemini-backed generator. Lazy: `@google/genai` is an optional peer
 * dependency, so a missing package surfaces as a `MissingOptionalDependencyError` here.
 *
 * Without an explicit `model` the request goes through `withModelFallback` (built-in names, then the live model list of
 * the key); the model that answered is remembered for the following calls. Errors other than a 404 are re-thrown as
 * the original error so rate-limit handling still sees its status.
 */
export async function createGeminiTextGenerator(apiKey: string, model?: string): Promise<TextGenerator> {
  const client = await createGeminiClient(apiKey);
  let working: string | undefined;
  return {
    async generate({ system, prompt }): Promise<string> {
      const call = async (name: string): Promise<string> => {
        const response = await client.models.generateContent({
          model: name,
          contents: prompt,
          config: {
            systemInstruction: system,
            responseMimeType: "application/json",
            temperature: 0.2,
            maxOutputTokens: 4096,
          },
        });
        return response.text ?? "";
      };
      if (model !== undefined) return call(model);
      try {
        if (working !== undefined) return await call(working);
        const outcome = await withModelFallback(call, { apiKey });
        working = outcome.model;
        return outcome.value;
      } catch (error) {
        throw error instanceof ModelRequestError ? error.cause : error;
      }
    },
  };
}
