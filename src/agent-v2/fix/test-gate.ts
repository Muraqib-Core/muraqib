import { linkNodeModules, runCommand, safeOutput, type CommandRun } from "./command-check.js";
import { testCommandsFor } from "../ai-fix/commands.js";
import { copyProject, removeCopy } from "./project-copy.js";

/** Default time limit of ONE test run, in milliseconds. The gate runs the tests twice (before, after), so the worst case is double. */
export const DEFAULT_TEST_TIMEOUT_MS = 300_000;

/** Variables that stop test runners from waiting for input or watching files (`vitest` and `jest` read `CI`). */
const TEST_ENV: NodeJS.ProcessEnv = { CI: "1" };

/** How the test layer is handled in a session: the command that will run, or why nothing will. */
export interface TestGatePlan {
  command?: string;
  /** Why the batch test gate does not run (`--no-test-gate`, no test script, covered by `--verify-cmd`). Set when `command` is not. */
  reason?: string;
}

/**
 * Decides what the test layer is for a project.
 *
 * @param projectRoot - Project folder
 * @param verifyCommands - `--verify-cmd` commands: when given they are the project's checks and run per fix, so the
 *   batch gate does not repeat them
 * @param skip - `--no-test-gate` (does not switch off `--verify-cmd`, which the user asked for by name)
 * @returns `npm test` when the project has a real test script, else the reason there is no batch gate
 */
export function testGatePlan(projectRoot: string, verifyCommands: readonly string[], skip: boolean): TestGatePlan {
  if (verifyCommands.length > 0) return { reason: `covered by --verify-cmd (${verifyCommands.join("; ")}), run per fix` };
  if (skip) return { reason: "skipped with --no-test-gate" };
  const commands = testCommandsFor(projectRoot, []);
  return commands === undefined ? { reason: "no test script in package.json" } : { command: commands.join(" && ") };
}

/** What the batch test run said. `skipped` carries the reason the tests could not judge the fixes. */
export interface TestGateResult {
  state: "ok" | "failed" | "skipped";
  command: string;
  reason?: string;
  /** Redacted tail of the output of the failing run. */
  output?: string;
  /** Test runs made (0 to 2) and the time they took, so the cost is visible in the report. */
  runs: number;
  durationMs: number;
  timeoutMs: number;
}

/**
 * Runs the project's tests on the batch of kept fixes: once on the untouched project (the baseline) and once on the
 * final tree. The fixes are accepted by the tests only when the baseline passes (a suite that already fails proves
 * nothing) and the final tree passes. Cost: two test runs per session, each limited by `timeoutMs`; nothing runs when
 * no fix was kept.
 */
export class TestGate {
  private baseline: Promise<{ run: CommandRun; ms: number }> | undefined;

  constructor(private readonly options: { command: string; timeoutMs: number; projectRoot: string }) {}

  /**
   * Starts the baseline run on a copy of the project, once, at the moment the first fix is about to be kept (the project
   * is still untouched then). The copy is made before this returns, so a fix applied right after cannot leak into it.
   */
  ensureBaseline(): void {
    if (this.baseline !== undefined) return;
    const copy = copyProject(this.options.projectRoot);
    linkNodeModules(this.options.projectRoot, copy, undefined, { passed: [], warnings: [] });
    const started = Date.now();
    this.baseline = runCommand(this.options.command, copy, this.options.timeoutMs, TEST_ENV).then(
      (run) => ({ run, ms: Date.now() - started }),
      (error: unknown) => ({ run: { ok: false, tsErrors: 0, errorLines: [], detail: error instanceof Error ? error.message : "unknown error", output: "" }, ms: Date.now() - started }),
    ).finally(() => {
      try {
        removeCopy(copy);
      } catch {
        // A copy a killed process still holds is left to the OS temp cleanup.
      }
    });
  }

  /**
   * Runs the final-tree test and judges it against the baseline.
   *
   * @param workRoot - The tree holding every kept fix (a temp copy in propose mode, the project in apply mode)
   * @returns The verdict; `skipped` when no baseline exists (nothing was kept) or it already fails
   */
  async run(workRoot: string): Promise<TestGateResult> {
    const { command, timeoutMs } = this.options;
    const base = { command, timeoutMs };
    if (this.baseline === undefined) return { ...base, state: "skipped", reason: "no fix was kept, so there was nothing to test", runs: 0, durationMs: 0 };
    const before = await this.baseline;
    if (!before.run.ok) return { ...base, state: "skipped", reason: `the tests already fail before the fixes (${before.run.detail}), so they cannot judge them`, runs: 1, durationMs: before.ms };
    const copy = copyProject(workRoot);
    try {
      linkNodeModules(this.options.projectRoot, copy, undefined, { passed: [], warnings: [] });
      const started = Date.now();
      const after = await runCommand(command, copy, timeoutMs, TEST_ENV);
      const durationMs = before.ms + (Date.now() - started);
      if (after.ok) return { ...base, state: "ok", runs: 2, durationMs };
      return { ...base, state: "failed", reason: `${command} fails with the kept fixes applied and passed without them (${after.detail})`, output: safeOutput(after.output), runs: 2, durationMs };
    } finally {
      try {
        removeCopy(copy);
      } catch {
        // The verdict is decided; a copy a killed process still holds is left to the OS temp cleanup.
      }
    }
  }
}

/** `npm test runs twice ...`: the cost notice printed before a session that will run the gate. Empty when it will not run. */
export function testGateNotice(plan: TestGatePlan, timeoutMs: number): string {
  if (plan.command === undefined) return "";
  return `Test gate: "${plan.command}" runs on the untouched project and again after the kept fixes (2 runs, at most ${Math.round(timeoutMs / 1000)}s each). --no-test-gate skips it, --verify-timeout changes the limit.\n`;
}
