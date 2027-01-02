/**
 * CLI command runners: audit (plain and guided), agent, scan-layer delegation.
 */
import { mkdirSync, writeFileSync } from "fs";
import { resolve, dirname } from "path";
import type { CliOptions, AuditReport, OutputFormat } from "./types.js";
import { formatReport } from "./formatters.js";
import { advisoryText } from "./advisory.js";
import { runAuditForAgent } from "../agent/run-audit-for-agent.js";
import { getSystemContext } from "../agent/system-context.js";
import { AGENT_TOOL_DEFINITIONS } from "../agent/tool-definitions.js";
import { shouldUseInteractive } from "./interactive-policy.js";
import type { ExtendedCliOptions } from "./args.js";
import { createAuditReport } from "./audit-report.js";
import { extensionHint } from "./extension-hint.js";
import { DEFAULT_FAIL_ON, FAIL_ON_LEVELS, meetsFailOn, resolveFailOn } from "../core/audit-exit-code.js";
import { DEFAULT_BASELINE_FILE, resolveBaselinePath } from "../orchestrator/baseline.js";
import type { FailOnLevel } from "../core/audit-exit-code.js";
import { assertWriteStaysInside } from "../shared/fs-safe.js";

export type InteractiveUi = typeof import("./interactive.js");

/** Loads the guided UI on demand (injected by the entry point so importing the library never pulls in @clack/prompts). */
export type InteractiveUiLoader = () => Promise<InteractiveUi>;

/** Runs the scan layer's CLI (resolve / image / runtime) and returns the exit code it set. */
export async function runScanLayer(scanArgs: string[]): Promise<number> {
  const { main: runScanCli } = await import("../scan/cli.js");
  process.exitCode = undefined;
  await runScanCli(scanArgs);
  return typeof process.exitCode === "number" ? process.exitCode : 0;
}

/** Runs the agent command: a deterministic JSON report, printed or written to `--output`. */
async function runAgentCommand(options: ExtendedCliOptions): Promise<number> {
  const report = await runAuditForAgent({
    projectRoot: options.projectRoot,
    modules: options.modules,
    skipModules: options.skipModules,
    securityUrl: options.securityUrl,
    osv: options.osv,
    docker: options.docker,
    aiAdvisory: options.aiAdvisory,
    failOnWarning: options.failOnWarning,
    failOn: options.failOn,
    maxIssues: options.maxIssues,
    noIgnore: options.noIgnore,
    workspaces: options.workspaces,
  });
  const json = JSON.stringify(report, null, 2);
  if (options.output) writeReportFile(options.projectRoot ?? process.cwd(), resolve(process.cwd(), options.output), json);
  else console.log(json);
  return report.exitCode ?? (report.verdict === "fail" ? 1 : 0);
}

/**
 * Asks the user what to audit. Returns false when they cancelled (the cancellation is already shown).
 * Only called in guided mode (`--interactive`).
 */
async function promptAuditChoices(ui: InteractiveUi, options: ExtendedCliOptions): Promise<boolean> {
  if (!options.modules) {
    const picked = await ui.promptCategories();
    if (!picked) {
      ui.showCancelled();
      return false;
    }
    if (picked.modules) options.modules = picked.modules;
    if (!options.securityUrl && picked.modules?.includes("security-guard")) {
      const url = await ui.promptSecurityUrl();
      if (url === null) {
        ui.showCancelled();
        return false;
      }
      options.securityUrl = url;
    }
  }
  if (!options.osv && !options.docker && !options.aiAdvisory) {
    const choices = await ui.promptScanChoices();
    if (!choices) {
      ui.showCancelled();
      return false;
    }
    options.osv = choices.osv;
    options.docker = choices.docker;
    options.aiAdvisory = choices.aiAdvisory;
  }
  return true;
}

/** Performs one follow-up the user picked after the report was shown. */
function performFollowUp(ui: InteractiveUi, projectRoot: string, report: AuditReport, action: string, workspaces: boolean | undefined): void {
  if (action === "all") console.log(formatReport(report, "text", { all: true, workspaces }));
  else if (action === "fixes") ui.showFixes(report);
  else if (action === "ai") ui.showAssistantPrompt(report);
  else if (action === "html") {
    const htmlPath = resolve(process.cwd(), "muraqib-report.html");
    writeReportFile(projectRoot, htmlPath, formatReport(report, "html"));
    console.log(`Report saved to ${htmlPath}`);
  }
}

/** Keeps offering follow-ups until the user finishes (or cancels, which reads as "done"). */
async function offerFollowUps(ui: InteractiveUi, projectRoot: string, report: AuditReport, workspaces: boolean | undefined): Promise<void> {
  const hasIssues = report.summary.total > 0;
  for (let action = await ui.promptAfterReport(hasIssues); action !== "done"; action = await ui.promptAfterReport(hasIssues)) {
    performFollowUp(ui, projectRoot, report, action, workspaces);
  }
}

/** Exit code of a finished audit: the report's own code, else derived from the summary. */
function exitCodeFor(report: AuditReport, failOn: FailOnLevel, failOnWarning: boolean | undefined): number {
  if (report.exitCode !== undefined) return report.exitCode;
  const level = resolveFailOn(failOn, failOnWarning);
  const { summary } = report;
  return FAIL_ON_LEVELS.some((severity) => summary[severity] > 0 && meetsFailOn(severity, level)) ? 1 : 0;
}

/** Loads the guided UI when this run should be interactive; explains why when `--interactive` was refused. */
async function loadInteractiveUi(options: ExtendedCliOptions, load: InteractiveUiLoader): Promise<InteractiveUi | null> {
  const interactive = shouldUseInteractive({
    flag: options.interactive,
    format: options.format ?? "text",
    hasOutputFile: Boolean(options.output),
    stdoutIsTTY: Boolean(process.stdout.isTTY),
    stdinIsTTY: Boolean(process.stdin.isTTY),
    env: process.env,
  });
  const ui = interactive ? await load() : null;
  if (options.interactive === true && !ui) {
    console.error("ℹ️  Interactive mode needs a terminal and text output (not CI, pipes, --json/--format or --output); continuing non-interactively.");
  }
  return ui;
}

/** Writes a report, creating the folder of `--output` when it does not exist yet. */
function writeReportFile(projectRoot: string, path: string, content: string): void {
  assertWriteStaysInside(projectRoot, path);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** Writes the formatted report to `--output`, or prints it; the guided UI shows it itself when there is no file. */
async function deliverReport(
  ui: InteractiveUi | null,
  options: ExtendedCliOptions,
  report: AuditReport,
  formatted: string
): Promise<void> {
  if (ui && !options.output) {
    ui.showReport(report, options.verbose);
    if (options.interactive === true) await offerFollowUps(ui, options.projectRoot ?? process.cwd(), report, options.workspaces);
  } else if (options.output) {
    const outputPath = resolve(process.cwd(), options.output);
    writeReportFile(options.projectRoot ?? process.cwd(), outputPath, formatted);
    if (options.verbose) {
      console.log(`✅ Report saved to: ${outputPath}`);
    }
  } else {
    console.log(formatted);
  }
}

/** Tells on stderr (so a JSON or SARIF report on stdout stays parseable) when the baseline file was written or pruned. */
function announceBaselineWrite(options: ExtendedCliOptions, report: AuditReport): void {
  const file = resolveBaselinePath(options.projectRoot ?? process.cwd(), options.baseline ?? DEFAULT_BASELINE_FILE);
  if (options.updateBaseline === true) console.error(`✅ Baseline written: ${file}`);
  const pruned = report.baselined?.pruned ?? 0;
  if (options.pruneBaseline === true && pruned > 0) console.error(`✅ Baseline pruned: ${pruned} finding(s) removed from ${file}`);
}

/** CSV and SARIF have no place for free text: say so, rather than drop advice the user asked for without a word. */
function announceUnshownAdvisory(format: OutputFormat | undefined, report: AuditReport): void {
  if ((format !== "csv" && format !== "sarif") || advisoryText(report.modules) === undefined) return;
  console.error(`[muraqib] AI advisory: advice was received, but the ${format} format cannot hold it, so it is not in the report. Use --format text, json, md or html.`);
}

/** Whether a module filter left nothing to run: nothing was checked then, so the run must not pass. */
function selectedNothing(options: ExtendedCliOptions, report: AuditReport): boolean {
  const filtered = Boolean(options.modules?.length || options.skipModules?.length);
  return filtered && Object.keys(report.modules).length === 0;
}

/** Runs the default audit command: optional guided prompts, the audit itself and report output. */
async function runAuditCommand(options: ExtendedCliOptions, load: InteractiveUiLoader): Promise<number> {
  const ui = await loadInteractiveUi(options, load);
  if (ui) {
    ui.showIntro(options.projectRoot ?? process.cwd());
    if (options.interactive === true && !(await promptAuditChoices(ui, options))) return 130;
  }

  const auditOptions = {
    ...(options as CliOptions & { securityUrl?: string }),
    scan: Boolean(options.osv || options.docker || options.aiAdvisory || options.env || options.engine),
    aiAdvisory: options.aiAdvisory ?? false,
    dockerNative: options.dockerNative ?? false,
  };

  if (options.verbose) {
    console.log("🚀 Starting Muraqib Core audit...");
    console.log(`📁 Project root: ${auditOptions.projectRoot}`);
    console.log(`📊 Format: ${auditOptions.format}`);
  }

  const report = ui
    ? await ui.withSpinner("Running audit modules...", () => createAuditReport(auditOptions))
    : await createAuditReport(auditOptions);

  if (!ui && selectedNothing(options, report)) {
    console.error("❌ Error: no module ran, so nothing was checked. A URL module needs --url or --security-url; 'scan' needs --osv, --docker or --env.");
    return 2;
  }

  await deliverReport(ui, options, report, formatReport(report, auditOptions.format, { all: options.all, maxLines: options.maxLines, quiet: options.quiet, workspaces: options.workspaces }));

  announceBaselineWrite(options, report);
  announceUnshownAdvisory(auditOptions.format, report);
  const hint = extensionHint({
    format: auditOptions.format ?? "text",
    hasOutputFile: Boolean(options.output),
    quiet: options.quiet === true,
    stdoutIsTTY: Boolean(process.stdout.isTTY),
    env: process.env,
  });
  if (hint !== undefined) console.error(hint);
  if (ui) ui.showOutro(report);
  if (options.verbose) {
    console.log("✅ Audit completed successfully");
  }

  return exitCodeFor(report, auditOptions.failOn ?? DEFAULT_FAIL_ON, auditOptions.failOnWarning);
}

/** Runs a parsed command whose project root has already been resolved. */
export async function runCommand(
  command: NonNullable<ExtendedCliOptions["command"]>,
  options: ExtendedCliOptions,
  load: InteractiveUiLoader
): Promise<number> {
  switch (command) {
    case "context":
      console.log(JSON.stringify(getSystemContext(), null, 2));
      return 0;
    case "tool-schema":
      console.log(JSON.stringify(AGENT_TOOL_DEFINITIONS, null, 2));
      return 0;
    case "agent":
      return runAgentCommand(options);
    case "resolve":
      // `muraqib -p <dir> resolve ...` : run the real resolution workflow in the target project
      if (options.projectRoot) process.chdir(options.projectRoot);
      return runScanLayer(["resolve"]);
    case "audit":
    default:
      return runAuditCommand(options, load);
  }
}
