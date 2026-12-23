import type { AiFixHook, AiRunInfo } from "../fix/types.js";
import { NO_TEST_COMMAND, testCommandsFor } from "./commands.js";
import { MAX_ERRORS } from "./config.js";
import { createAiFixHook, type GeneratorFactory } from "./propose.js";

/** The help lines of `--ai-fix`, shared by `fix` and `run`. */
export const AI_FIX_USAGE = `  --ai-fix                 Off by default. For a noImplicitAny change that adds compiler errors, ask Gemini for minimal
                           type annotations (at most ${MAX_ERRORS} places). It SENDS lines of your code (the error lines with 3 lines
                           of context, the compiler messages and the file paths; the content of every string and
                           comment is replaced by a token, and nothing is sent if a secret is still found). Needs GEMINI_API_KEY. A patch is kept only if tsc and your tests
                           pass on a copy (npm test, or --verify-cmd), it adds no any / @ts-ignore / @ts-expect-error /
                           eslint-disable, and in apply mode you confirm it. With --dry-run the exact request is
                           printed and nothing is sent. On the Gemini free tier Google may use submitted data to improve its products
`;

/** The hook to pass to the session, or the reason `--ai-fix` cannot run (printed, and the command then exits with 1). */
export type AiFixSetup = { hook: AiFixHook } | { blocked: string };

/**
 * Builds the AI step for a command that got `--ai-fix`. Without a test command (and not a dry run) it is blocked, so
 * nothing is sent for a patch that could never be verified.
 *
 * @param projectRoot - Project folder
 * @param verifyCommands - `--verify-cmd` list
 * @param dryRun - True when `--dry-run` was given explicitly
 * @param factory - Replaces the real Gemini client (tests)
 */
export function setupAiFix(projectRoot: string, verifyCommands: readonly string[], dryRun: boolean, factory?: GeneratorFactory): AiFixSetup {
  const commands = testCommandsFor(projectRoot, verifyCommands);
  if (commands === undefined && !dryRun) return { blocked: NO_TEST_COMMAND };
  return { hook: createAiFixHook({ testCommands: commands ?? [], dryRun, factory }) };
}

/** True when `--ai-fix` was asked for and did not do its job (nothing was sent, the request failed, no model answered). The command must then not exit 0. */
export function aiFailed(info: AiRunInfo | undefined): boolean {
  return info?.failure !== undefined;
}

/**
 * The stderr line for a `--ai-fix` run in which nothing went wrong and there was still nothing to ask the model, or
 * the run stopped before the AI step (`info` undefined).
 *
 * @param info - What the AI step reported
 * @returns The line, or `undefined` when a request was sent, printed (dry run), reused or reported as failed
 */
export function aiIdleNotice(info: AiRunInfo | undefined): string | undefined {
  if (info === undefined) return "[muraqib] AI fix did not run: the command stopped before the AI step. Nothing was sent to Gemini.";
  if (info.sent || info.failure !== undefined || info.payload !== undefined || info.snippetsSent > 0) return undefined;
  return "[muraqib] AI fix had nothing to do: no noImplicitAny change was rejected for adding compiler errors. Nothing was sent to Gemini.";
}

/** The AI section of a report: what was sent, what came back, what was kept or discarded, and loudly why it did not run. */
export function aiLines(info: AiRunInfo | undefined): string[] {
  if (info === undefined) return [];
  const lines = ["", "AI fix (--ai-fix)"];
  if (info.failure !== undefined) lines.push(`  FAILED: ${info.failure}`);
  lines.push(`  Sent to Gemini: ${info.sent ? `${info.snippetsSent} snippet(s)${info.model === undefined ? "" : `, model ${info.model}`}` : "nothing"}`);
  if (info.errorsFound > 0) lines.push(`  Compiler errors the change adds: ${info.errorsFound}`);
  if (info.sent) lines.push(`  Edits the model proposed that passed the guardrails: ${info.patchesProposed}`);
  for (const note of info.notes) lines.push(`  ${note}`);
  for (const reason of info.discarded) lines.push(`  discarded: ${reason}`);
  if (info.payload !== undefined) lines.push("", "  Exactly what would be sent:", ...info.payload.split("\n").map((l) => `  | ${l}`));
  return lines;
}
