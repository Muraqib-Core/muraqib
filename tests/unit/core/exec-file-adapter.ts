import { vi } from "vitest";
import { ManagerCommandError } from "../../../src/utils/run-manager.js";
import type * as RunManagerModule from "../../../src/utils/run-manager.js";

/** Callback shape of `child_process.execFile`, which the upgrade-orchestrator specs script their commands with. */
export type ExecFileCallback = (error: Error | null, stdout: string, stderr: string) => void;

/** The scripted process launcher. Specs set its implementation and read its calls like a mocked `execFile`. */
export const execFile = vi.fn<(command: string, args: string[], options: unknown, callback: ExecFileCallback) => void>();

/**
 * A `run-manager` module whose `runManager` is routed through {@link execFile}, so a spec scripts the exit code and
 * output of each command with the callback style it already uses.
 *
 * @param actual - The real module, for everything but `runManager`
 * @returns The module to hand to `vi.mock`
 */
export function runManagerViaExecFile(actual: typeof RunManagerModule): typeof RunManagerModule {
  return {
    ...actual,
    runManager: (name, args, options) =>
      new Promise<string>((resolve, reject) => {
        execFile(name, args, options, (error, stdout, stderr) => {
          const output = `${stdout ?? ""}${stderr ?? ""}`;
          if (error === null || error === undefined) resolve(output);
          else reject(new ManagerCommandError(error.message, "exit", output, 1));
        });
      }),
  };
}
