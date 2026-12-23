/**
 * The AI advisory inside an audit report: where it is stored and how its text is made safe to print.
 */

/** The key of the report's `modules` entry that holds the advisory. */
export const ADVISORY_MODULE = "ai-advisory";

/** The heading every human-readable format puts above the advisory. */
export const ADVISORY_HEADING = "AI advice (written by Gemini, not verified by Muraqib)";

// eslint-disable-next-line no-control-regex
const TERMINAL_SEQUENCES = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/**
 * The advisory text of a report, without terminal escape sequences or control characters (the text comes from a model).
 *
 * @param modules - The report's modules
 * @returns The text, or `undefined` when the report has no advisory
 */
export function advisoryText(modules: Readonly<Record<string, unknown>>): string | undefined {
  const entry = modules[ADVISORY_MODULE];
  if (typeof entry !== "object" || entry === null || !("advisory" in entry) || typeof entry.advisory !== "string") return undefined;
  const text = entry.advisory.replace(TERMINAL_SEQUENCES, "").trim();
  return text === "" ? undefined : text;
}
