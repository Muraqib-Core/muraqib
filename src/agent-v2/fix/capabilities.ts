import { typeCheckUnavailable } from "./check-steps.js";
import type { LayerName } from "./layers.js";
import { detectLinters, lintCommandFor } from "./lint-gate.js";
import { testGatePlan } from "./test-gate.js";

/** Whether one verification layer would run for this project, and how (`via`) or why not (`reason`). */
export interface LayerAvailability {
  available: boolean;
  via?: string;
  reason?: string;
}

/**
 * Which layers `fix` / `run` could use on this project, without running anything. Printed in `plan --json` under
 * `verification` (additive: the plan's `schemaVersion` stays `1.0`) so a caller knows before fixing what a "kept" fix
 * will and will not have been checked by.
 *
 * @param projectRoot - Project folder
 * @returns One entry per layer; `audit` is always available
 */
export function describeLayers(projectRoot: string): Record<LayerName, LayerAvailability> {
  const tscWhy = typeCheckUnavailable(projectRoot);
  const script = lintCommandFor(projectRoot);
  const linters = script === undefined ? detectLinters(projectRoot) : { tools: [] };
  const tests = testGatePlan(projectRoot, [], false);
  return {
    audit: { available: true, via: "muraqib audit on a temporary copy" },
    tsc: tscWhy === undefined ? { available: true, via: "tsc --noEmit" } : { available: false, reason: tscWhy },
    lint: script !== undefined ? { available: true, via: script } : linters.tools.length > 0 ? { available: true, via: `${linters.tools.join(" + ")} on the changed files` } : { available: false, reason: "reason" in linters ? (linters.reason ?? "no linter found") : "no linter found" },
    tests: tests.command !== undefined ? { available: true, via: tests.command } : { available: false, reason: tests.reason ?? "no test script" },
  };
}
