import type { GoogleGenAI } from "@google/genai";
import { warn } from "../shared/logger.js";
import { loadOptionalDependency, MissingOptionalDependencyError } from "../utils/optional-dependency.js";

/**
 * Lazily load the optional `@google/genai` peer dependency and build a client.
 * @throws MissingOptionalDependencyError when `@google/genai` is not installed
 */
export async function createGeminiClient(apiKey: string): Promise<GoogleGenAI> {
  const { GoogleGenAI: Client } = await loadOptionalDependency<typeof import("@google/genai")>(
    "@google/genai",
    "the Gemini AI advisor"
  );
  return new Client({ apiKey });
}

let sendNoticeShown = false;

/**
 * Tell the user, once per process and on stderr, what is about to leave the machine.
 * It is a single line, never a prompt, so CI and non-interactive runs are unaffected.
 */
export function noticeBeforeAiSend(): void {
  if (sendNoticeShown) return;
  sendNoticeShown = true;
  warn(
    "[muraqib] AI advisory: sending redacted finding text, dependency names with plain version ranges and env variable names (no values) to Gemini."
  );
}

let explainNoticeShown = false;

/**
 * Tell the user, once per process and on stderr, what `muraqib-agent --explain` is about to send.
 * Its payload differs from `--ai-advisory` (file path and line, no dependency or env data), so it has
 * its own wording; each wording prints at most once per process.
 */
export function noticeBeforeExplainSend(): void {
  if (explainNoticeShown) return;
  explainNoticeShown = true;
  warn(
    "[muraqib] AI explain: sending finding id, severity, fix class, file path, line, title and redacted detail to Gemini (no file contents or code snippets)."
  );
}

let missingGenAIWarned = false;

/** Warn (once per process) that the optional AI advisor is disabled because its dependency is missing. */
export function warnIfGenAIMissing(error: unknown): void {
  if (error instanceof MissingOptionalDependencyError && !missingGenAIWarned) {
    missingGenAIWarned = true;
    warn(`[muraqib] AI advisor disabled: ${error.message}`);
  }
}

let aiFixNoticeShown = false;

/**
 * Printed to stderr (once per process) right before `muraqib-agent --ai-fix` sends code to Gemini. Unlike every other
 * AI feature, this one sends lines of source code, so the notice names exactly what leaves the machine.
 *
 * @param what - Plain-language list of what is sent (files, line counts), built from the real payload
 */
export function noticeBeforeAiFixSend(what: string): void {
  if (aiFixNoticeShown) return;
  aiFixNoticeShown = true;
  warn(
    `[muraqib] AI fix: sending ${what} to Gemini: the lines of code at the compiler errors with 3 lines of context each, the compiler messages and the file paths. Secrets are redacted first and nothing is sent if one is still found. No other file and no .env file is sent. ` +
      "On the Gemini free tier Google may use submitted data to improve its products; use a paid-tier key if that is not acceptable. Use --ai-fix --dry-run to see the exact request without sending it."
  );
}

/** Test hook: lets a test see the notice again. */
export function resetAiFixNoticeForTests(): void {
  aiFixNoticeShown = false;
}
