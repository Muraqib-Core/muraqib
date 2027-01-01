/**
 * Programmatic audit report creation used by the CLI and the public API.
 */
import type { CliOptions, AuditReport } from "./types.js";
import { ADVISORY_MODULE } from "./advisory.js";
import { auditExitCode, resolveFailOn } from "../core/audit-exit-code.js";
import { DEFAULT_BASELINE_FILE, type BaselineOptions } from "../orchestrator/baseline.js";
import { collectAuditResults } from "../orchestrator/collect-results.js";
import type { ValidationEngineName } from "../scan/guard/core/engine-detector.js";

/** The baseline settings of the options; `--update-baseline` alone uses the default file name. */
export function baselineOption(options: Pick<CliOptions, "baseline" | "updateBaseline" | "pruneBaseline">): BaselineOptions | undefined {
  if (options.baseline === undefined && options.updateBaseline !== true) return undefined;
  return { path: options.baseline ?? DEFAULT_BASELINE_FILE, update: options.updateBaseline === true, prune: options.pruneBaseline === true };
}

/**
 * Create audit report.
 *
 * @param options - Options
 * @returns Create audit report result
 */
export async function createAuditReport(
  options: CliOptions & {
    securityUrl?: string | undefined;
    scan?: boolean;
    aiAdvisory?: boolean;
    dockerNative?: boolean;
    env?: "build" | "prod" | undefined;
    engine?: ValidationEngineName | undefined;
  }
): Promise<AuditReport> {
  const root = options.projectRoot;
  const { results: scanned, aiAdvisory: aiText, ignored, baselined, skipped, notAnalysed, apps, uncheckedPackages } = await collectAuditResults({
    projectRoot: root,
    modules: options.modules,
    skipModules: options.skipModules,
    securityUrl: options.securityUrl,
    scan: options.scan,
    aiAdvisory: options.aiAdvisory,
    dockerNative: options.dockerNative,
    mode: options.env,
    engine: options.engine,
    baseline: baselineOption(options),
    noIgnore: options.noIgnore,
    workspaces: options.workspaces,
  });

  const issues = scanned.flatMap((r) => r.issues);
  const count = (sev: string) => issues.filter((i) => i.severity === sev).length;

  const modules: Record<string, unknown> = {};
  for (const r of scanned) modules[r.module] = r;
  if (aiText) modules[ADVISORY_MODULE] = { advisory: aiText };

  return {
    timestamp: Date.now(),
    projectRoot: root,
    exitCode: auditExitCode(scanned, resolveFailOn(options.failOn, options.failOnWarning)),
    summary: {
      total: issues.length,
      critical: count("critical"),
      error: count("error"),
      warning: count("warning"),
      info: count("info"),
    },
    modules,
    ...(ignored.issues > 0 ? { ignored } : {}),
    ...(baselined === undefined ? {} : { baselined }),
    ...(skipped === undefined ? {} : { skipped }),
    ...(notAnalysed === undefined ? {} : { notAnalysed }),
    ...(apps === undefined ? {} : { apps }),
    ...(uncheckedPackages === undefined ? {} : { uncheckedPackages }),
  };
}
