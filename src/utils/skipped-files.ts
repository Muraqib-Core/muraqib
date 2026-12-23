/**
 * A ledger of the source files an audit could not analyse, so the report can say what it did not look at
 * instead of staying silent. The file scanner records into the ledger of the audit that is running; outside an
 * audit (a unit test, a direct call) recording does nothing.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { toPosix } from "../shared/paths.js";

/**
 * Why a source file was not analysed:
 * - `tooLarge`: over the size limit (1 MB), usually generated or bundled code
 * - `longLine`: a line over 2000 characters, minified or data rather than code
 * - `unreadable`: it could not be read (permissions, a broken symlink, deleted mid-scan)
 * - `undecodable`: it is not UTF-8 text (UTF-16, or binary content with NUL bytes)
 * - `outsideProject`: a symbolic link leads to a file outside the project, which is not read
 */
export type SkipReason = "tooLarge" | "longLine" | "unreadable" | "undecodable" | "outsideProject";

/** Reasons in the order the report lists them. */
export const SKIP_REASONS: readonly SkipReason[] = ["tooLarge", "longLine", "unreadable", "undecodable", "outsideProject"];

/** How many files were skipped, in total and per reason (only reasons that occurred are present). */
export interface SkippedSummary {
  files: number;
  reasons: Partial<Record<SkipReason, number>>;
}

/** Skipped files of the running audit, keyed by `/`-separated path so one file is counted once however it is spelled. */
const ledger = new AsyncLocalStorage<Map<string, SkipReason>>();

/**
 * Notes that a file was skipped. The first reason recorded for a file wins, and the same file seen by several
 * guards is counted once. Does nothing outside {@link collectSkippedFiles}.
 *
 * @param file - Path of the skipped file (absolute, with `/` or `\` separators)
 * @param reason - Why it was skipped
 */
export function recordSkippedFile(file: string, reason: SkipReason): void {
  const skipped = ledger.getStore();
  const key = toPosix(file);
  if (skipped !== undefined && !skipped.has(key)) skipped.set(key, reason);
}

/** Tallies the ledger; `undefined` when nothing was skipped, so a clean audit adds nothing to its report. */
function summarize(skipped: ReadonlyMap<string, SkipReason>): SkippedSummary | undefined {
  if (skipped.size === 0) return undefined;
  const reasons = SKIP_REASONS.reduce<Partial<Record<SkipReason, number>>>((counts, reason) => {
    const count = [...skipped.values()].filter((value) => value === reason).length;
    return count > 0 ? { ...counts, [reason]: count } : counts;
  }, {});
  return { files: skipped.size, reasons };
}

/**
 * Runs `run` with a fresh ledger and returns its value together with what the file scanner skipped meanwhile.
 * Concurrent audits keep separate ledgers.
 *
 * @param run - The audit work (everything it awaits is covered)
 * @returns The value of `run` and the skip summary (`undefined` when no file was skipped)
 */
export async function collectSkippedFiles<T>(run: () => Promise<T>): Promise<{ value: T; skipped: SkippedSummary | undefined }> {
  const skipped = new Map<string, SkipReason>();
  const value = await ledger.run(skipped, run);
  return { value, skipped: summarize(skipped) };
}

const REASON_LABELS: Readonly<Record<SkipReason, string>> = {
  tooLarge: "over 1 MB",
  longLine: "line over 2000 characters",
  unreadable: "unreadable",
  undecodable: "not UTF-8 text",
  outsideProject: "link to a file outside the project",
};

/**
 * One line for the text report, such as `3 file(s) skipped (over 1 MB: 2, unreadable: 1)`.
 *
 * @param skipped - The summary of an audit
 * @returns The line, or `undefined` when no file was skipped
 */
export function formatSkippedLine(skipped: SkippedSummary | undefined): string | undefined {
  if (skipped === undefined || skipped.files === 0) return undefined;
  const parts = SKIP_REASONS.filter((reason) => (skipped.reasons[reason] ?? 0) > 0).map((reason) => `${REASON_LABELS[reason]}: ${skipped.reasons[reason]}`);
  return `${skipped.files} file(s) skipped (${parts.join(", ")})`;
}
