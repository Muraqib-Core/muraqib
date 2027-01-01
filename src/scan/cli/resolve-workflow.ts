import { escapeControls, sanitizeForDisplay } from "../../utils/safe-output.js";
import * as x from "@clack/prompts";
import { styleText } from "node:util";
import type { ProjectContext } from "../core/context/project-context.js";
import { DependencyGraph } from "../core/resolution/dependency-graph.js";
import { ResolutionEngine } from "../core/resolution/resolution-engine.js";
import { ResolutionApplier } from "../core/resolution/resolution-applier.js";
import type { ApprovalDecision, ResolutionPlan, ResolutionResult } from "../core/resolution/resolution-plan.js";
import { AuditRunner, EXIT_SCANNER_FAILED, scannerFailed, type AuditReport } from "../core/runner/audit-runner.js";

const RULE = "────────────────────────────────────────────";

/** Scans the project; a failed scan ends the process. */
async function scanProject(context: ProjectContext, spinner: { stop: (message: string) => void }): Promise<AuditReport> {
  try {
    return await new AuditRunner().run(context, { enableAi: false });
  } catch (err: unknown) {
    spinner.stop("Failed to scan project dependencies.");
    return failScan(err);
  }
}

function failScan(err: unknown): never {
  const msg = err instanceof Error ? err.message : String(err);
  console.log(styleText("red", `\nScan error: ${escapeControls(msg)}\n`));
  return process.exit(1);
}

/** The nested apps with a vulnerable dependency of their own. A plan edits the `package.json` of one folder only. */
function appsToResolve(report: AuditReport): string[] {
  const manifests = report.findings.flatMap((finding) => (finding.dependencyProblem === undefined ? [] : (finding.location?.file ?? [])));
  return [...new Set(manifests.filter((file) => file.endsWith("/package.json")).map((file) => file.slice(0, file.lastIndexOf("/"))))].sort();
}

/** The OSV lookup of one folder. */
interface OsvLookup {
  /** The `package.json` of a nested app; undefined for the project root. */
  manifest: string | undefined;
  /** `partial` when some packages were checked, `failed` when none was. */
  state: "complete" | "partial" | "failed";
  /** Why the lookup is not complete. */
  reason: string;
  /** One line for each package that was not checked. Empty when the lookup failed before asking about any. */
  unchecked: string[];
}

/**
 * How the OSV lookups of a report went. The runner does not throw when a scanner fails: it records that in the
 * coverage, and the findings alone look the same as those of a project without vulnerabilities.
 */
function osvLookups(report: AuditReport): OsvLookup[] {
  return report.scannerCoverage
    .filter((entry) => entry.scanner === "osv")
    .map((entry) => {
      const manifest = entry.scannedInputs[0] ?? entry.skippedInputs[0];
      const problem = report.findings.find(
        (finding) => finding.source === "osv" && finding.category === "reliability" && finding.location?.file === manifest
      );
      return {
        manifest,
        state: scannerFailed(entry) ? "failed" : entry.status === "partial" ? "partial" : "complete",
        reason: problem?.message ?? "The OSV lookup did not finish.",
        unchecked: entry.diagnostics,
      };
    });
}

/** When nothing was checked the reason matters more than the names, so a long list is cut. */
const MAX_FAILED_LINES = 5;

/** Says which dependencies were not checked, and why. */
function printIncompleteLookup({ manifest, state, reason, unchecked }: OsvLookup): void {
  const where = manifest === undefined ? "" : ` in ${manifest}`;
  const title = state === "failed" ? `✗ The dependencies${where} could not be checked` : `⚠ Some dependencies${where} were not checked`;
  console.log(styleText(["bold", state === "failed" ? "red" : "yellow"], escapeControls(`${title}: ${reason}`)));
  const shown = state === "failed" ? unchecked.slice(0, MAX_FAILED_LINES) : unchecked;
  for (const line of shown) console.log(`  • ${escapeControls(line)}`);
  if (shown.length < unchecked.length) console.log(`  ... and ${unchecked.length - shown.length} more`);
  console.log("");
}

/** What to say when there is no plan. Only a complete lookup that found nothing is clean. */
function noteNoPlans(report: AuditReport, complete: boolean): void {
  const vulnerable = report.findings.filter((finding) => finding.dependencyProblem !== undefined).length;
  if (vulnerable > 0) {
    x.note(
      `${vulnerable} vulnerable package(s) found, but none that resolve can change: it edits direct dependencies that have a fixed version.\nRun \`muraqib audit --osv\` to see them.`,
      "No Resolution Available"
    );
  } else if (complete) {
    x.note("No resolvable dependency problems detected in the current project.", "Clean Dependencies ✨");
  } else {
    x.note("No resolvable dependency problems in the packages that were checked.", "Incomplete Check");
  }
}

/** Plans are alternatives: with several, the user picks one to inspect. Returns undefined when cancelled or gone. */
async function choosePlan(plans: ResolutionPlan[]): Promise<ResolutionPlan | undefined> {
  // Applying one plan invalidates every plan generated from the old state.
  let selectedPlanId = plans[0]?.id;
  if (plans.length > 1) {
    const selection = await x.select({
      message: "Select one resolution candidate to inspect:",
      options: plans.map((plan) => ({
        value: plan.id,
        label: plan.planName,
        hint: `${plan.changes.length} package change(s), compatibility: ${plan.compatibility}`,
      })),
    });
    if (x.isCancel(selection)) {
      x.cancel("Resolution cancelled. No changes were applied.");
      return undefined;
    }
    selectedPlanId = String(selection);
  }

  const plan = plans.find((candidate) => candidate.id === selectedPlanId);
  if (!plan) x.cancel("The selected resolution candidate is no longer available.");
  return plan;
}

function printPlan(rawPlan: ResolutionPlan): void {
  const plan = sanitizeForDisplay(rawPlan);
  const primaryChange = plan.changes[0];
  const problem = plan.findingsResolved[0]?.dependencyProblem;
  const advisoryCount = problem?.advisoryCount ?? 1;

  console.log(
    `⚠  ${styleText(["bold", "yellow"], `${primaryChange?.packageName}@${primaryChange?.currentVersion}`)}`
  );
  console.log(
    `${styleText("red", `${advisoryCount} known security ${advisoryCount === 1 ? "advisory" : "advisories"}.`)}\n`
  );

  console.log(styleText(["bold", "cyan"], "Resolution Candidate:"));
  console.log(styleText("bold", plan.planName));
  console.log("");

  for (const c of plan.changes) {
    console.log(styleText("bold", c.packageName));
    console.log(`${styleText("red", c.currentVersion)} → ${styleText("green", c.targetVersion)}`);
    if (c.reason) {
      console.log(styleText("dim", `Reason: ${c.reason}`));
    }
    console.log("");
  }

  console.log("Security expectation:");
  console.log(`• ${plan.securityImpact}\n`);

  console.log("Compatibility evidence:");
  const compatibilityIcon = plan.compatibility === "Incompatible" ? "✗" : "•";
  console.log(`${compatibilityIcon} ${plan.compatibility}\n`);

  if (plan.limitations?.length) {
    console.log("Limitations:");
    for (const limitation of plan.limitations) console.log(`• ${limitation}`);
    console.log("");
  }

  console.log("Packages affected:");
  console.log(`${plan.affectedPackages.length}\n`);

  console.log("Risk:");
  console.log(`${plan.risk}\n`);
}

/** Strict approval prompt (default: No). */
async function confirmApply(): Promise<boolean> {
  const approval = await x.select({
    message: "Apply this resolution?",
    options: [
      { value: "yes", label: "Yes", hint: "Apply the approved dependency changes" },
      { value: "no", label: "No", hint: "Do not modify any project files" },
    ],
    initialValue: "no",
  });

  if (x.isCancel(approval) || approval !== "yes") {
    console.log("\n" + styleText("yellow", "Resolution cancelled."));
    console.log(styleText("dim", "No changes were applied.\n"));
    return false;
  }
  return true;
}

function printVerification(rawResult: ResolutionResult): void {
  const result = sanitizeForDisplay(rawResult);
  console.log("Verifying...");
  for (const step of result.verificationResults ?? []) {
    const icon = step.passed ? styleText("green", "✓") : styleText("red", "✗");
    const title = step.step.charAt(0).toUpperCase() + step.step.slice(1);
    console.log(`${icon} ${title}: ${step.status ?? "unknown"}${step.message ? ` — ${step.message}` : ""}`);
  }
}

const EXIT_SIGINT = 130;
const EXIT_SIGTERM = 143;
const HEARTBEAT_MS = 15_000;
const MS_PER_SECOND = 1000;

/**
 * Prints "still running" lines so a long install visibly stays alive. Plain lines, no spinner: a spinner is silent
 * when output is not a terminal, and it installs its own SIGINT handler.
 *
 * @param write - Where the line goes
 * @param label - What is running
 * @param intervalMs - Time between lines
 * @returns A function that stops the heartbeat
 */
export function startHeartbeat(write: (line: string) => void, label: string, intervalMs: number = HEARTBEAT_MS): () => void {
  const started = Date.now();
  const timer = setInterval(() => {
    write(`  ... ${label} still running (${Math.round((Date.now() - started) / MS_PER_SECOND)}s elapsed)`);
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

/** Applies an approved plan, reporting each stage; failure and stale states end the flow early. */
async function applyApprovedPlan(plan: ResolutionPlan, graph: DependencyGraph): Promise<void> {
  // Explicit approval decision
  const decision: ApprovalDecision = "approved";
  const applier = new ResolutionApplier(graph);

  console.log("\nRe-checking project state and applying only if it still matches...");

  console.log("\nApplying approved resolution...");
  for (const c of plan.changes) {
    console.log(styleText("green", `✓ ${escapeControls(`${c.packageName} ${c.currentVersion} → ${c.targetVersion}`)}`));
  }

  console.log("\nUpdating lockfile...");
  console.log(styleText("dim", `Running ${graph.packageManager} install. This can take several minutes; press Ctrl+C to cancel and restore package.json and the lockfile.`));
  const stopHeartbeat = startHeartbeat((line) => console.log(styleText("dim", line)), `${graph.packageManager} install`);

  let result: ResolutionResult;
  try {
    result = await applier.apply(plan, decision);
  } finally {
    stopHeartbeat();
  }
  console.log("");

  if (result.cancelled === true) {
    console.log(styleText("yellow", `✗ ${escapeControls(result.message)}`));
    process.exitCode = result.signal === "SIGTERM" ? EXIT_SIGTERM : EXIT_SIGINT;
    return;
  }

  if (result.status === "stale") {
    console.log(styleText("red", `✗ ${escapeControls(result.message)}`));
    return;
  }

  if (!result.applied) {
    console.log(styleText("red", `✗ Failed to apply resolution: ${escapeControls(result.message)}`));
    process.exitCode = 1;
    return;
  }

  printVerification(result);

  if (result.status === "applied") {
    console.log(styleText(["bold", "green"], "\nResolution completed successfully.\n"));
  } else {
    console.log(styleText(["bold", "yellow"], `\n${escapeControls(result.message)}\n`));
  }
  console.log(styleText("dim", RULE));
}

/**
 * Run resolve workflow.
 *
 * @param context - Context
 */
export async function runResolveWorkflow(context: ProjectContext): Promise<void> {
  console.log(styleText("dim", RULE));
  console.log(styleText(["bold", "cyan"], "Muraqib Dependency Resolution 🛡️"));
  console.log(styleText("dim", `${RULE}\n`));

  const spinner = x.spinner();
  spinner.start("Analyzing dependency graph & security advisories...");

  // 1. Run audit runner to collect findings
  const report = await scanProject(context, spinner);
  const lookups = osvLookups(report);
  const incomplete = lookups.filter((lookup) => lookup.state !== "complete");
  const failed = incomplete.some((lookup) => lookup.state === "failed");
  spinner.stop(incomplete.length === 0 ? "Dependency analysis complete.\n" : "Dependency analysis incomplete.\n");
  incomplete.forEach(printIncompleteLookup);

  // The findings are in nested apps only when the root has no package.json to edit.
  const apps = appsToResolve(report);
  if (apps.length > 0) {
    x.note(
      `Vulnerable dependencies were found in ${apps.length} app(s). Run resolve in each:\n${apps.map((app) => `muraqib -p ${escapeControls(app)} resolve`).join("\n")}`,
      "One app at a time"
    );
    process.exit(failed ? EXIT_SCANNER_FAILED : 0);
  }
  if (failed) process.exit(EXIT_SCANNER_FAILED);

  // No app has a direct dependency to change, and a split project has no root package.json to build a graph from.
  if (lookups.some((lookup) => lookup.manifest !== undefined)) {
    noteNoPlans(report, incomplete.length === 0);
    process.exit(0);
  }

  // 2. Build dependency graph and resolution engine
  const graph = new DependencyGraph(context.projectPath);
  const plans = new ResolutionEngine(graph).generatePlans(report.findings);

  if (plans.length === 0) {
    noteNoPlans(report, incomplete.length === 0);
    process.exit(0);
  }

  // Without a terminal the prompts would wait for a key that never comes, so only show the candidates.
  if (!process.stdin.isTTY) {
    for (const candidate of plans) printPlan(candidate);
    console.log(styleText("yellow", "Not an interactive terminal: nothing was changed."));
    console.log(styleText("dim", "Run `muraqib resolve` in a terminal to approve a resolution.\n"));
    return;
  }

  const plan = await choosePlan(plans);
  if (!plan) return;

  printPlan(plan);
  if (!(await confirmApply())) return;
  await applyApprovedPlan(plan, graph);
}
