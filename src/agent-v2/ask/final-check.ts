/**
 * What `verified` rests on: the project as it is NOW, checked after the fixes. The per-fix layers compare before and
 * after, so they accept a project that already has errors, or a file the compiler never reads. These checks do not.
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type ts from "typescript";
import { linkNodeModules, runCommand } from "../fix/command-check.js";
import { typeCheckUnavailable } from "../fix/check-steps.js";
import { TSC_COMMAND } from "../fix/fixers/tsconfig-flag.js";
import type { LayerResult } from "../fix/layers.js";
import { copyProject, removeCopy } from "../fix/project-copy.js";
import { testGatePlan, DEFAULT_TEST_TIMEOUT_MS } from "../fix/test-gate.js";

const load = createRequire(import.meta.url);

export interface FinalChecks {
  tsc: LayerResult;
  tests: LayerResult;
}

/** Which of `files` the project's tsconfig does not really type-check. */
function uncheckedFiles(projectRoot: string, files: readonly string[]): string[] {
  const api = load("typescript") as typeof ts;
  const config = api.readConfigFile(join(projectRoot, "tsconfig.json"), (path) => api.sys.readFile(path));
  const parsed = api.parseJsonConfigFileContent(config.config ?? {}, api.sys, resolve(projectRoot));
  const program = api.createProgram({ rootNames: parsed.fileNames, options: parsed.options });
  return files.filter((file) => {
    const path = resolve(projectRoot, file);
    if (program.getSourceFile(path) === undefined) return true;
    if (!/\.(?:ts|tsx|mts|cts)$/i.test(file) && parsed.options.checkJs !== true) return true;
    return /^\s*\/\/\s*@ts-nocheck/m.test(readFileSync(path, "utf-8"));
  });
}

async function run(projectRoot: string, command: string): Promise<{ ok: boolean; detail: string; errors: number }> {
  const copy = copyProject(projectRoot);
  try {
    linkNodeModules(projectRoot, copy, undefined, { passed: [], warnings: [] });
    const result = await runCommand(command, copy, DEFAULT_TEST_TIMEOUT_MS, { CI: "1" });
    return { ok: result.ok, detail: result.detail, errors: result.tsErrors };
  } finally {
    try {
      removeCopy(copy);
    } catch {
      // The result is known; a copy a killed process still holds is left to the OS temp cleanup.
    }
  }
}

async function typeCheck(projectRoot: string, files: readonly string[]): Promise<LayerResult> {
  const unavailable = typeCheckUnavailable(projectRoot);
  if (unavailable !== undefined) return { status: "skipped", reason: unavailable };
  const unchecked = uncheckedFiles(projectRoot, files);
  if (unchecked.length > 0) return { status: "skipped", reason: `the compiler does not check ${unchecked.join(", ")}` };
  const result = await run(projectRoot, TSC_COMMAND);
  if (result.ok) return { status: "ok" };
  return { status: "failed", reason: result.errors > 0 ? `tsc reports ${result.errors} error(s) in the project` : `tsc did not finish (${result.detail})` };
}

async function tests(projectRoot: string): Promise<LayerResult> {
  const plan = testGatePlan(projectRoot, [], false);
  if (plan.command === undefined || !existsSync(join(projectRoot, "package.json"))) return { status: "skipped", reason: plan.reason ?? "no test layer" };
  const result = await run(projectRoot, plan.command);
  return result.ok ? { status: "ok" } : { status: "failed", reason: `${plan.command} fails on the project as it is now (${result.detail})` };
}

/**
 * @param projectRoot - Project folder
 * @param files - Project-relative files the run changed
 * @returns What the compiler and the tests say now; a check that cannot run is `skipped`, never a pass
 */
export async function finalChecks(projectRoot: string, files: readonly string[]): Promise<FinalChecks> {
  const guarded = (check: Promise<LayerResult>): Promise<LayerResult> => check.catch((error: unknown) => ({ status: "skipped", reason: `could not run: ${error instanceof Error ? error.message : "unknown error"}` }));
  return { tsc: await guarded(typeCheck(projectRoot, files)), tests: await guarded(tests(projectRoot)) };
}
