import { createGeminiClient } from "../../ai/gemini-client.js";
import { describeGeminiError } from "../../ai/gemini-errors.js";
import { resolveModel } from "../../ai/model-config.js";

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

export { MODEL_HELP, isModelNotFound } from "../../ai/model-config.js";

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
 */
export async function createGeminiTextGenerator(apiKey: string, model: string = resolveModel()): Promise<TextGenerator> {
  const client = await createGeminiClient(apiKey);
  return {
    async generate({ system, prompt }): Promise<string> {
      const response = await client.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction: system,
          responseMimeType: "application/json",
          temperature: 0.2,
          maxOutputTokens: 4096,
        },
      });
      return response.text ?? "";
    },
  };
}
