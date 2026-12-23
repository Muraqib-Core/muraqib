/**
 * Runs the scan layer (AuditRunner) and maps its issues into an AuditResult so both layers
 * feed one unified report. Both layers share the AuditIssue model.
 */
import type { AuditIssue, AuditResult } from "../core/types.js";
import semver from "semver";
import { warn } from "../shared/logger.js";
import { createScanIssue, type DependencyProblemData, type OsvAdvisoryData } from "./core/findings/finding.js";
import type { ValidationEngineName } from "./guard/core/engine-detector.js";
import { createProjectContext } from "./core/context/project-context.js";
import { AuditRunner, type AuditReport as ScanReport } from "./core/runner/audit-runner.js";

const MAX_LISTED_ADVISORIES = 3;

/**
 * The lowest version that fixes one advisory for the installed version: the `fixed` event of the
 * range containing it. Ranges that do not contain the installed version (other major lines) are ignored.
 */
function fixedVersionFor(advisory: OsvAdvisoryData, installed: string): string | undefined {
  let best: string | undefined;
  for (const range of advisory.ranges ?? []) {
    let introduced = "0";
    for (const event of range.events ?? []) {
      if (event.introduced !== undefined) introduced = event.introduced;
      if (event.fixed === undefined || !semver.valid(event.fixed)) continue;
      if (introduced !== "0" && !semver.valid(introduced)) continue;
      const inRange = (introduced === "0" || semver.gte(installed, introduced)) && semver.lt(installed, event.fixed);
      if (inRange && (best === undefined || semver.lt(event.fixed, best))) best = event.fixed;
    }
  }
  return best;
}

/** Highest fix across all advisories = the lowest version that resolves every one of them. */
function upgradeTarget(problem: DependencyProblemData): string | undefined {
  if (!semver.valid(problem.installedVersion)) return problem.fixedVersions[problem.fixedVersions.length - 1];
  let target: string | undefined;
  for (const advisory of problem.advisories) {
    const fixed = fixedVersionFor(advisory, problem.installedVersion);
    if (fixed !== undefined && semver.valid(fixed) && (target === undefined || semver.gt(fixed, target))) target = fixed;
  }
  return target;
}

/** Summarise OSV advisories as "ids (+N more)" and the upgrade target. */
function describeDependencyProblem(problem: DependencyProblemData): { ids: string; upgrade?: string } {
  const ids = problem.advisories.map((a) => a.id);
  const shown = ids.slice(0, MAX_LISTED_ADVISORIES).join(", ");
  const extra = ids.length - MAX_LISTED_ADVISORIES;
  const description: { ids: string; upgrade?: string } = { ids: extra > 0 ? `${shown} (+${extra} more)` : shown };
  const target = upgradeTarget(problem);
  if (target) description.upgrade = `Upgrade ${problem.package} to >= ${target}`;
  return description;
}

/**
 * Report-time enrichment for OSV dependency problems: lists the advisory ids in the message and
 * recommends the lowest fixing version. Other issues pass through untouched.
 */
export function enrichIssue(issue: AuditIssue): AuditIssue {
  if (!issue.dependencyProblem) return issue;
  const { ids, upgrade } = describeDependencyProblem(issue.dependencyProblem);
  const enriched: AuditIssue = { ...issue };
  if (ids) enriched.message = `${issue.message} Advisories: ${ids}.`;
  const recommendation = issue.recommendation ?? upgrade;
  if (recommendation) enriched.recommendation = recommendation;
  return enriched;
}

export interface ScanAuditOptions {
  enableAi?: boolean;
  dockerNative?: boolean;
  mode?: "build" | "prod";
  engine?: ValidationEngineName | undefined;
}

export interface ScanAuditOutcome {
  result: AuditResult;
  report: ScanReport;
}

/** Runs the scan layer's AuditRunner (env files, OSV, compatibility, Docker, optional AI) and maps it to an AuditResult. */
export async function runScanAudit(projectRoot: string, options: ScanAuditOptions = {}): Promise<ScanAuditOutcome> {
  const started = Date.now();
  const context = createProjectContext(projectRoot);
  let report: ScanReport;
  try {
    report = await new AuditRunner().run(context, {
      mode: options.mode ?? "build",
      enableAi: options.enableAi ?? false,
      dockerNative: options.dockerNative ?? false,
      ...(options.engine ? { engine: options.engine } : {}),
    });
  } catch (error) {
    const diagnostic = error instanceof Error ? error.message : String(error);
    if (options.enableAi === true) warn("[muraqib] AI advisory skipped: the scan layer did not complete.");
    report = {
      mode: options.mode ?? "build",
      engine: options.engine ?? "custom",
      findings: [createScanIssue({
        id: "scan-execution-failed", title: "Scan execution failed", message: diagnostic,
        severity: "high", category: "reliability", source: "audit-runner", confidence: "confirmed",
      })],
      totalParsedLines: 0,
      scannedEnvFiles: [],
      aiAdvisory: null,
      hasBlockingIssues: true,
      exitCode: 3,
      scannerCoverage: [{
        scanner: "audit-runner", status: "failed", scannedInputs: [],
        skippedInputs: context.envFiles, diagnostics: [diagnostic],
      }],
    };
  }
  const issues = report.findings.map(enrichIssue);
  const failed = report.exitCode === 3;
  const result: AuditResult = {
    status: failed ? "error" : report.hasBlockingIssues ? "issues" : issues.length === 0 ? "ok" : issues.some((i) => i.severity === "critical" || i.severity === "error") ? "issues" : "warning",
    module: "scan",
    issues,
    message: failed
      ? "Scan layer could not complete reliably"
      : `Scan layer: ${issues.length} finding(s) across ${report.scannerCoverage.length} scanner(s)`,
    timestamp: Date.now(),
    duration: Date.now() - started,
    scan: {
      mode: report.mode,
      exitCode: report.exitCode,
      hasBlockingIssues: report.hasBlockingIssues,
      scannerCoverage: report.scannerCoverage,
    },
  };
  return { result, report };
}
