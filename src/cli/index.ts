/**
 * Muraqib CLI - Command Line Interface
 * Main entry point for running audits from the command line
 */
import { escapeControls } from "../utils/safe-output.js";
import { FAIL_ON_FLAG, NO_IGNORE_FLAG, WORKSPACES_FLAG, assertBaselineSupported, aiAdvisoryIgnoredNotice, assertKnownArguments, expandInlineValues, ignoredPathWarning, parseArgs, resolveProjectRoot } from "./args.js";
import { runCommand, runScanLayer } from "./commands.js";
import { installAsciiOutput } from "../shared/ascii.js";
import { isMainModule } from "../shared/paths.js";
import { CLI_FLAGS } from "../shared/constants.js";
import { EXIT_USAGE, UsageError, usageMessage } from "../shared/usage-error.js";
import type { InteractiveUi } from "./commands.js";

export { formatReport } from "./formatters.js";
export { createAuditReport } from "./audit-report.js";
export type { CliOptions, AuditReport, OutputFormat } from "./types.js";

// Loaded on demand so importing the library never pulls in @clack/prompts
const loadInteractiveUi = (): Promise<InteractiveUi> => import("./interactive.js");

const SCAN_COMMANDS = new Set(["resolve", "image", "runtime"]);

/**
 * Says on stderr that `--ai-advisory` does nothing here, when it was given and there is a target without an AI step.
 */
function noteIgnoredAiAdvisory(args: readonly string[], target: string | undefined): void {
  if (target !== undefined && args.includes("--ai-advisory")) console.error(aiAdvisoryIgnoredNotice(target));
}

/** The name of a `muraqib` command without an AI step, or undefined for `audit` and `agent`. */
function noAiCommand(command: string): string | undefined {
  return command === "audit" || command === "agent" ? undefined : `'muraqib ${command}'`;
}

// Flags belonging to the 13-module workflow: its exact `--skip-<module>` names, --url, --upgrade, ...
// Matched by exact name, so a newer `--skip-*` flag of the main CLI (`--skip-modules`) is not taken for one.
const LEGACY_SKIP_FLAGS: readonly string[] = [
  CLI_FLAGS.SKIP_ENV,
  CLI_FLAGS.SKIP_NETWORK,
  CLI_FLAGS.SKIP_MEMORY,
  CLI_FLAGS.SKIP_SECURITY,
  CLI_FLAGS.SKIP_DEAD_CODE,
  CLI_FLAGS.SKIP_DEPENDENCIES,
  CLI_FLAGS.SKIP_ASYNC,
  CLI_FLAGS.SKIP_CONFIG,
  CLI_FLAGS.SKIP_PERFORMANCE,
  CLI_FLAGS.SKIP_OPTIMIZER,
  CLI_FLAGS.SKIP_RENDER_BLOCKING,
];
const WORKFLOW_FLAGS = new Set(["--url", "--path", "--upgrade", "--safe", "--presets", "--schedule", "--silent", ...LEGACY_SKIP_FLAGS]);
function usesWorkflowFlags(args: string[]): boolean {
  return args.some((a) => WORKFLOW_FLAGS.has(a));
}

/** Flags only `muraqib audit` reads; next to a workflow flag they would be ignored without a word. */
function assertNoAuditOnlyFlags(args: readonly string[]): void {
  // The workflow runner judges whole modules (pass/fail) and has no severity levels, so a gate set with --fail-on would silently not apply
  if (args.includes(FAIL_ON_FLAG)) {
    throw new UsageError(usageMessage("--fail-on does not apply to the workflow runner (--skip-<module>, --url, --path, --upgrade, --safe, --presets, --schedule, --silent); run `muraqib audit` without those flags to use it."));
  }
  const ignored = [NO_IGNORE_FLAG, WORKSPACES_FLAG].find((flag) => args.includes(flag));
  if (ignored !== undefined) {
    throw new UsageError(usageMessage(`${ignored} does not apply to the workflow runner; run \`muraqib audit\` without the workflow flags to use it.`));
  }
}

/**
 * Run cli.
 *
 * @param args - Args
 * @returns Run cli result
 */
export async function runCli(typedArgs: string[]): Promise<number> {
  installAsciiOutput(typedArgs);
  // `--flag=value` becomes `--flag value`, the form every parser below reads
  const args = expandInlineValues(typedArgs);
  try {
    // resolve / image / runtime are served by the scan layer (dependency resolution, Trivy image, runtime inspection)
    if (args[0] && SCAN_COMMANDS.has(args[0])) return await runScanLayer(args);

    // hook install / uninstall / run manage the git hooks (loaded on demand so hooks start fast)
    noteIgnoredAiAdvisory(args, args[0] === "hook" ? "'muraqib hook'" : undefined);
    if (args[0] === "hook") return await (await import("../hooks/cli.js")).runHookCli(args.slice(1));

    // ai doctor checks the Gemini setup (key, SDK, network, usable models, one test call)
    if (args[0] === "ai") return await (await import("../ai/doctor.js")).runAiCli(args.slice(1));
    // An unknown option or command is an error (exit 2), also for the workflow flags below, which read their own
    assertKnownArguments(args);

    // Workflow-style audit (13 modules, --skip-*, --url, --upgrade ...) is served by the workflow runner
    if (usesWorkflowFlags(args) && !args.some((a) => SCAN_COMMANDS.has(a))) {
      assertNoAuditOnlyFlags(args);
      noteIgnoredAiAdvisory(args, "the workflow runner (--skip-<module>, --url, --upgrade, --silent, ...)");
      const { run: runWorkflowCli } = await import("./audit-cli.js");
      await runWorkflowCli();
      return typeof process.exitCode === "number" ? process.exitCode : 0;
    }

    const options = parseArgs(args);
    const command = options.command ?? "audit";
    assertBaselineSupported(command, options);
    noteIgnoredAiAdvisory(args, noAiCommand(command));
    // stderr, so a JSON or SARIF report on stdout stays parseable
    for (const ignored of options.ignoredPaths ?? []) console.error(`⚠ ${ignoredPathWarning(ignored)}`);

    if (command !== "context" && command !== "tool-schema") {
      options.projectRoot = resolveProjectRoot(options.projectRoot ?? process.cwd());
    }
    return await runCommand(command, options, loadInteractiveUi);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message);
      return EXIT_USAGE;
    }
    console.error(
      "❌ Error:",
      escapeControls(error instanceof Error ? error.message : String(error))
    );
    return 1;
  }
}

// CLI entry point
const isMain = isMainModule(import.meta.url, process.argv[1]);
if (isMain) {
  const args = process.argv.slice(2);
  runCli(args)
    .then((code) => {
      // Set exitCode instead of calling process.exit() so large stdout payloads
      // are fully flushed when piped (process.exit truncates at the 64KB pipe buffer).
      process.exitCode = code;
    })
    .catch((error) => {
      console.error("Fatal error:", error);
      process.exitCode = 1;
    });
}
