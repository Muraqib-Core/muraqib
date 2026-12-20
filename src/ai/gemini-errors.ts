/**
 * @file src/ai/gemini-errors.ts
 * @description Safe, short descriptions of failed Gemini requests, shared by every AI feature.
 */
import { MODEL_HELP, ModelNotFoundError, ModelRequestError } from "./model-config.js";

/**
 * A short, safe reason for a failed Gemini request, shown to the user instead of the raw error.
 * Only an HTTP status, a fixed hint and an upper-case network code (such as `ENOTFOUND`) can appear:
 * the SDK's message text is used for classification only and is never copied, because it could
 * echo request details.
 */
export function describeGeminiError(error: unknown): string {
  const base = "Gemini request failed";
  if (error instanceof ModelNotFoundError) return error.message;
  if (error instanceof ModelRequestError) return describeGeminiError(error.cause);
  if (typeof error !== "object" || error === null) return base;
  const { status, message, cause, code } = error as { status?: unknown; message?: unknown; cause?: unknown; code?: unknown };
  const text = String(message ?? "");
  if (typeof status === "number") {
    if (status === 400 && /API key not valid|API_KEY_INVALID/i.test(text)) return `${base} (HTTP 400: the API key was rejected as invalid)`;
    const hints: Record<number, string> = {
      400: "the request was rejected; the key type or the request format may not be accepted",
      401: "authentication failed; this key type or value is not accepted",
      403: "permission denied; the key may be restricted, or the Gemini API is not enabled for its project",
      404: `model not found or no longer available (Google can keep listing a retired model); ${MODEL_HELP}`,
    };
    const hint = hints[status] ?? (status >= 500 ? "Gemini server error; try again later" : "unexpected response");
    return `${base} (HTTP ${status}: ${hint})`;
  }
  const inner = typeof cause === "object" && cause !== null ? (cause as { code?: unknown }).code : undefined;
  const networkCode = [code, inner].find((c): c is string => typeof c === "string" && /^[A-Z][A-Z0-9_]{3,}$/.test(c));
  return networkCode === undefined ? base : `${base} (network error ${networkCode}: check your internet connection or proxy)`;
}
