/**
 * The verification layers a fix can pass, and the honest wording about them.
 *
 * - `audit`: the Muraqib audit re-run on a copy (the issue is gone, no new issue).
 * - `tsc`: `tsc --noEmit` before/after, when the project has a tsconfig and its own TypeScript.
 * - `lint`: the project's `npm run lint`, or its local ESLint/Biome on the changed files, before/after.
 * - `tests`: the project's `npm test` (or the `--verify-cmd` commands) on the batch of kept fixes.
 *
 * A layer that did not run is `skipped` with a reason. A report never calls a fix "verified" unless all four ran, and
 * says "re-audit only" when the audit was the only one that did.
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
  const layers = `checked: ${LAYER_NAMES.map((name) => `${name} ${layerWord(checks[name])}`).join(", ")}`;
  return auditOnly(checks) ? `${layers} - only checked by re-audit: not type-checked, linted or tested` : layers;
}

/** True only when every layer ran and passed: the one case in which a report may say "verified". */
export function fullyVerified(checks: FixChecks | undefined): boolean {
  return checks !== undefined && LAYER_NAMES.every((name) => checks[name].status === "ok");
}

/** True when the re-audit was the only layer that judged the fix: nothing compiled, linted or tested it. */
export function auditOnly(checks: FixChecks | undefined): boolean {
  return checks !== undefined && checks.audit.status === "ok" && LAYER_NAMES.every((name) => name === "audit" || checks[name].status === "skipped");
}

/** `verified` when all four layers passed, `accepted, re-audit only` when only the audit ran, else `accepted` (see {@link checksLine}). */
export function acceptanceWord(checks: FixChecks | undefined): "verified" | "accepted" | "accepted, re-audit only" {
  if (fullyVerified(checks)) return "verified";
  return auditOnly(checks) ? "accepted, re-audit only" : "accepted";
}

/** ` (2 only checked by re-audit)` after a count of accepted fixes; empty when every one was checked further. */
export function auditOnlyNote(all: readonly (FixChecks | undefined)[]): string {
  const n = all.filter(auditOnly).length;
  return n === 0 ? "" : ` (${n} only checked by re-audit)`;
}

/**
 * The `not checked:` lines of a list of kept fixes, once per distinct (layer, reason) with how many fixes it concerns, so
 * a report of thirty fixes says "tests not checked: no test script [30 of 30 fixes]" once instead of thirty times. Each
 * fix's own `checked:` line still names every layer, so nothing is hidden by the grouping.
 */
export function notCheckedSummary(all: readonly (FixChecks | undefined)[]): string[] {
  const kept = all.filter((c): c is FixChecks => c !== undefined);
  return LAYER_NAMES.flatMap((name) => {
    const reasons = new Map<string, number>();
    for (const checks of kept) if (checks[name].status === "skipped") reasons.set(checks[name].reason ?? "no reason given", (reasons.get(checks[name].reason ?? "no reason given") ?? 0) + 1);
    return [...reasons].map(([reason, n]) => `not checked: ${name} (${reason}) [${n} of ${kept.length} fix${kept.length === 1 ? "" : "es"}]`);
  });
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
