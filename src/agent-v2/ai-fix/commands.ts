import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripBom } from "../../shared/json-text.js";

/** npm's placeholder `test` script, which fails on purpose and proves nothing. */
const DEFAULT_STUB = /no test specified/i;

/**
 * The commands that must pass before and after an AI patch: the user's `--verify-cmd` list, else the project's `npm test`.
 * An AI patch is never sent for, or kept without, a test that passes, so a project with neither gets `undefined`.
 *
 * @param projectRoot - Project folder
 * @param verifyCommands - Commands given with `--verify-cmd`
 * @returns The commands, or `undefined` when there is nothing that can judge a patch
 */
export function testCommandsFor(projectRoot: string, verifyCommands: readonly string[]): string[] | undefined {
  if (verifyCommands.length > 0) return [...verifyCommands];
  const manifest = join(projectRoot, "package.json");
  if (!existsSync(manifest)) return undefined;
  try {
    const parsed = JSON.parse(stripBom(readFileSync(manifest, "utf-8"))) as { scripts?: { test?: unknown } };
    const script = parsed.scripts?.test;
    return typeof script === "string" && script.trim() !== "" && !DEFAULT_STUB.test(script) ? ["npm test"] : undefined;
  } catch {
    return undefined;
  }
}

/** What to tell the user when {@link testCommandsFor} finds nothing. */
export const NO_TEST_COMMAND = "the project has no test command: add a `test` script to package.json or pass --verify-cmd <command>; AI patches are only kept when tests pass, so nothing was sent";
