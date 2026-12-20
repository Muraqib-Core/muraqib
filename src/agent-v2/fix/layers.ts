/**
 * The verification layers a fix can pass, and the honest wording about them.
 *
 * - `audit`: the Muraqib audit re-run on a copy (the issue is gone, no new issue).
 * - `tsc`: `tsc --noEmit` before/after, when the project has a tsconfig and its own TypeScript.
 * - `lint`: the project's `npm run lint`, or its local ESLint/Biome on the changed files, before/after.
 * - `tests`: the project's `npm test` (or the `--verify-cmd` commands) on the batch of kept fixes.
 *
 * A layer that did not run is `skipped` with a reason. A report never calls a fix "verified" unless all four ran.
 */
export type LayerName = "audit" | "tsc" | "lint" | "tests";

/** What one layer said about one fix. `reason` explains `skipped` and `failed`; for `ok` it may say how it was judged. */
export interface LayerResult {
  status: "ok" | "failed" | "skipped";
  reason?: string | undefined;
}

/** The four layers of one fix. */
export type FixChecks = Record<LayerName, LayerResult>;

/** Layers in the order they run and are printed. */
export const LAYER_NAMES: readonly LayerName[] = ["audit", "tsc", "lint", "tests"];

/** `ok`, `FAILED (reason)` or `skipped (reason)`. */
function layerWord(result: LayerResult): string {
  if (result.status === "ok") return "ok";
  const detail = result.reason === undefined ? "" : ` (${result.reason})`;
  return result.status === "failed" ? `FAILED${detail}` : `skipped${detail}`;
}

/** `checked: audit ok, tsc ok, lint ok, tests skipped (no test script)`. */
export function checksLine(checks: FixChecks): string {
  return `checked: ${LAYER_NAMES.map((name) => `${name} ${layerWord(checks[name])}`).join(", ")}`;
}

/** One `not checked: <layer> (<reason>)` line per layer that did not run; empty when all four ran. */
export function notCheckedLines(checks: FixChecks): string[] {
  return LAYER_NAMES.filter((name) => checks[name].status === "skipped").map((name) => `not checked: ${name} (${checks[name].reason ?? "no reason given"})`);
}

/** True only when every layer ran and passed: the one case in which a report may say "verified". */
export function fullyVerified(checks: FixChecks | undefined): boolean {
  return checks !== undefined && LAYER_NAMES.every((name) => checks[name].status === "ok");
}

/** `verified` when all four layers passed, else `accepted`: kept by the layers that did run (see {@link checksLine}). */
export function acceptanceWord(checks: FixChecks | undefined): "verified" | "accepted" {
  return fullyVerified(checks) ? "verified" : "accepted";
}

/** The two report lines of a kept fix: what was checked, and what was not (absent when everything ran). */
export function checksLines(checks: FixChecks | undefined): string[] {
  if (checks === undefined) return [];
  return [checksLine(checks), ...notCheckedLines(checks)];
}

/** The shape {@link testGateLine} reads (a subset of the session's `testGate`). */
export interface TestGateSummary {
  state: "ok" | "failed" | "skipped";
  command?: string | undefined;
  reason?: string | undefined;
  runs: number;
  durationMs: number;
  timeoutMs?: number | undefined;
}

/** One line on the test layer of a session, with its cost: `tests: npm test ok (2 runs, 14.2s)` or `tests: not run (no test script in package.json)`. */
export function testGateLine(info: TestGateSummary): string {
  const cost = `${info.runs} run${info.runs === 1 ? "" : "s"}, ${(info.durationMs / 1000).toFixed(1)}s${info.timeoutMs === undefined ? "" : `, limit ${Math.round(info.timeoutMs / 1000)}s each`}`;
  if (info.state === "ok") return `tests: ${info.command ?? "tests"} passed before and after the kept fixes (${cost})`;
  if (info.state === "failed") return `tests: FAILED - ${info.reason ?? "the tests fail"} (${cost})`;
  return `tests: not run (${info.reason ?? "no reason given"})${info.runs > 0 ? ` (${cost})` : ""}`;
}
