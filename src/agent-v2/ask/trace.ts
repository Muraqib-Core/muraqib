import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { defaultCacheDir } from "../explain/cache.js";
import { redactDeep } from "./safe.js";

/** Records one step of a run. */
export type Trace = (event: string, data: Record<string, unknown>) => void;

/** Where the trace of a run goes when `--trace` is not given: outside the project, so it never dirties the tree. */
export function defaultTracePath(now: Date = new Date()): string {
  return join(defaultCacheDir(), "traces", `ask-${now.toISOString().replace(/[:.]/g, "-")}.jsonl`);
}

/**
 * A JSON-lines trace. Every value is redacted before it is written. A trace that cannot be written is reported
 * once and does not stop the run.
 *
 * @param file - The trace file
 * @param secrets - Exact values that must never appear
 * @param onError - Told once when writing fails
 */
export function fileTrace(file: string, secrets: readonly string[], onError: (message: string) => void): Trace {
  let failed = false;
  return (event, data) => {
    if (failed) return;
    try {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), event, ...(redactDeep(data, secrets) as Record<string, unknown>) })}\n`, { mode: 0o600 });
    } catch (error) {
      failed = true;
      onError(`the trace could not be written to ${file}: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  };
}
