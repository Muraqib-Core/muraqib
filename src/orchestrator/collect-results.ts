/**
 * Runs the guard orchestrator (plus the optional scan layer) and returns typed results.
 * Shared by the CLI report builder and the agent API so neither re-implements module selection.
 */
import { AuditOrchestrator } from "../core/orchestrator.js";
import { buildAuditContext } from "../core/audit-context.js";
import { SQL_INJECTION_MODULE } from "../core/sql-injection-guard.js";
import { applyMuraqibIgnore, type IgnoredSummary } from "./apply-ignore.js";
import { applyBaseline, buildBaseline, readBaseline, resolveBaselinePath, writeBaseline, type BaselineOptions, type BaselinedSummary } from "./baseline.js";
import { runScanAudit } from "../scan/bridge.js";
import { withIgnoreDisabled } from "../utils/muraqib-ignore.js";
import { findNotAnalysed, type NotAnalysedSummary } from "./not-analysed.js";
import { findCheckablePackages, findProjectApps, findUncheckedPackages, type UncheckedPackages } from "./project-packages.js";
import { collectSkippedFiles, type SkippedSummary } from "../utils/skipped-files.js";
import type { AuditResult } from "../core/types.js";
import type { ValidationEngineName } from "../scan/guard/core/engine-detector.js";

export interface CollectOptions {
  projectRoot: string;
  /** Substring filters on module names (case-insensitive). */
  modules?: string[] | undefined;
  /** Substring filters on module names (case-insensitive); matching modules are not run. */
  skipModules?: string[] | undefined;
  securityUrl?: string | undefined;
  /** Include the scan layer (OSV, Docker, compatibility, env files). */
  scan?: boolean | undefined;
  aiAdvisory?: boolean | undefined;
  dockerNative?: boolean | undefined;
  /** Blocking policy mode for the scan layer (defaults to build). */
  mode?: "build" | "prod" | undefined;
  /** Preferred env-validation engine for the scan layer. */
  engine?: ValidationEngineName | undefined;
  /** Hide the findings a baseline file accepts, or (with `update`) write that file from this run. */
  baseline?: BaselineOptions | undefined;
  /** Disregard `.muraqibignore` and `muraqib-ignore-secret` (`--no-ignore`). */
  noIgnore?: boolean | undefined;
  /** Check the nested packages of a project with a root `package.json` too (`--workspaces`); `compatibility-guard` only. */
  workspaces?: boolean | undefined;
}

export interface CollectedResults {
  results: AuditResult[];
  /** AI advisory text, only when the scan layer ran with AI enabled. */
  aiAdvisory: string | null;
  /** Issues hidden because their file is listed in `.muraqibignore`. */
  ignored: IgnoredSummary;
  /** What the baseline did; `undefined` when no baseline was used or it changed nothing. */
  baselined: BaselinedSummary | undefined;
  /** Source files the guards could not analyse (too large, a very long line, unreadable, not UTF-8); `undefined` when none. */
  skipped: SkippedSummary | undefined;
  /** Per module, the project source files it did not analyse (`.js` for `async-guard`, ...); `undefined` when none. Not an issue. */
  notAnalysed: NotAnalysedSummary | undefined;
  /** The apps of a project without a root `package.json`. */
  apps: string[] | undefined;
  /** Nested packages whose settings no module looked at. */
  uncheckedPackages: UncheckedPackages | undefined;
}

/**
 * Runs the selected guards (and the scan layer when requested) against a project, then hides the
 * issues whose file is listed in `.muraqibignore` (applied once, here, for every module).
 *
 * @param options - Project root, module filter and scan-layer settings
 * @returns The per-module results, the files the guards skipped, the source files some modules did not analyse and, when the scan layer ran with AI, its advisory text
 */
export async function collectAuditResults(options: CollectOptions): Promise<CollectedResults> {
  return options.noIgnore === true ? withIgnoreDisabled(() => collect(options)) : collect(options);
}

async function collect(options: CollectOptions): Promise<CollectedResults> {
  const root = options.projectRoot;
  const wanted = options.modules?.map((m) => m.trim().toLowerCase()).filter(Boolean) ?? [];
  const skipped = options.skipModules?.map((m) => m.trim().toLowerCase()).filter(Boolean) ?? [];
  const nestedPackages = options.workspaces === true ? findCheckablePackages(root) : [];
  const orchestrator = new AuditOrchestrator(buildAuditContext(root), {
    projectRoot: root,
    nestedPackages,
    asyncTargetPath: root,
    configProjectRoot: root,
    dependencyTargetPath: root,
    dockerProjectRoot: root,
    imageTargetPath: root,
    deadCodeTargetPath: root,
    secretsProjectRoot: root,
    envDocsProjectRoot: root,
    reactProjectRoot: root,
    securityPatternsProjectRoot: root,
    // Opt-in: created only when a filter names it, so a default audit and filters such as `guard` stay as they were.
    sqlInjectionProjectRoot: wanted.some((name) => name.startsWith("sql") && SQL_INJECTION_MODULE.includes(name)) ? root : undefined,
    securityTargetUrl: options.securityUrl,
    moduleFilter: wanted,
    skipModules: skipped,
  });

  const { value: unified, skipped: skippedFiles } = await collectSkippedFiles(() => orchestrator.execute());
  const results = unified.results.filter((r) => {
    const name = r.module.toLowerCase();
    return (wanted.length === 0 || wanted.some((w) => name.includes(w))) && !skipped.some((s) => name.includes(s));
  });

  let aiAdvisory: string | null = null;
  // `scan` is an explicit opt-in flag, so a module filter narrows the guards but never drops the scan layer.
  if (options.scan) {
    const outcome = await runScanAudit(root, {
      enableAi: options.aiAdvisory ?? false,
      dockerNative: options.dockerNative ?? false,
      ...(options.mode ? { mode: options.mode } : {}),
      ...(options.engine ? { engine: options.engine } : {}),
    });
    results.push(withoutGuardDuplicates(outcome.result, results));
    aiAdvisory = outcome.report.aiAdvisory;
  }
  const filtered = applyMuraqibIgnore(root, results);
  const baselined = applyBaselineOption(root, filtered.results, options.baseline);
  const ran = baselined.results.map((r) => r.module);
  const notAnalysed = findNotAnalysed(root, ran);
  const uncheckedPackages = findUncheckedPackages(root, ran, nestedPackages);
  return { results: baselined.results, aiAdvisory, ignored: filtered.ignored, baselined: baselined.summary, skipped: skippedFiles, notAnalysed, apps: findProjectApps(root), uncheckedPackages };
}

/**
 * The scan layer runs the Docker rules and the compatibility rules too; a finding `docker-guard` already reported, or
 * `compatibility-guard` in a nested app, is not counted again. One in the root `package.json` is still in both modules:
 * dropping it would change the results of every single-app project.
 */
function withoutGuardDuplicates(scan: AuditResult, others: readonly AuditResult[]): AuditResult {
  const key = (issue: AuditResult["issues"][number]): string =>
    JSON.stringify([issue.code, issue.location?.file, issue.location?.line, issue.message]);
  const alsoInGuard = (module: string, issue: AuditResult["issues"][number]): boolean =>
    module === "docker-guard" || (module === "compatibility-guard" && issue.location?.file !== "package.json");
  const reported = new Set(others.flatMap((r) => r.issues.filter((issue) => alsoInGuard(r.module, issue)).map(key)));
  const issues = scan.issues.filter((issue) => !reported.has(key(issue)));
  return issues.length === scan.issues.length ? scan : { ...scan, issues };
}

/**
 * Applies `--baseline`, `--update-baseline` and `--prune`. Updating writes the file from the current findings and
 * then hides all of them, so the run that records a baseline passes; pruning rewrites the file without the accepted
 * findings that no longer occur and never adds one; otherwise the file is only read. Without a baseline option the
 * results are returned unchanged. With one, the summary is always present, so a report shows the baseline was used.
 */
function applyBaselineOption(
  root: string,
  results: AuditResult[],
  option: BaselineOptions | undefined
): { results: AuditResult[]; summary: BaselinedSummary | undefined } {
  if (option === undefined) return { results, summary: undefined };
  const path = resolveBaselinePath(root, option.path);
  if (option.update) writeBaseline(root, path, buildBaseline(root, results));
  const applied = applyBaseline(root, results, readBaseline(path));
  const dropped = applied.summary.resolved;
  if (option.prune === true && dropped > 0) writeBaseline(root, path, applied.pruned);
  const summary: BaselinedSummary = { ...applied.summary, updated: option.update, ...(option.prune === true ? { pruned: dropped } : {}) };
  return { results: applied.results, summary };
}
