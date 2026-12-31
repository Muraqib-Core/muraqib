/**
 * One Muraqib run over a folder of the project.
 */
import { runAuditForAgent, type AgentAuditOptions, type AgentReport } from "@muraqib/core";
import { clean } from "./clean.js";

/**
 * `memory-guard` measures the memory of the process doing the audit, not the project. In a server that stays up the
 * numbers change between two runs, which would read as findings that appeared or were hidden.
 */
export const SELF_MODULE = "memory-guard";

const SEVERITY_ORDER = ["critical", "error", "warning", "info"] as const;

/** The report without {@link SELF_MODULE}, with the counts and the verdict made to match. */
function aboutProject(report: AgentReport, failOn: AgentAuditOptions["failOn"]): AgentReport {
  const issues = report.issues.filter((issue) => issue.module !== SELF_MODULE);
  const modules = report.modules.filter((module) => module.name !== SELF_MODULE);
  const summary = { ...report.summary, total: issues.length };
  for (const severity of SEVERITY_ORDER) summary[severity] = issues.filter((issue) => issue.severity === severity).length;
  const failing: readonly string[] = SEVERITY_ORDER.slice(0, SEVERITY_ORDER.indexOf(failOn ?? "error") + 1);
  return { ...report, issues, modules, summary, verdict: issues.some((issue) => failing.includes(issue.severity)) ? "fail" : "pass" };
}

/** What the model may choose. Everything else of the agent API stays off (see the README). */
export interface Target {
  folder: string;
  modules?: string[] | undefined;
  osv: boolean;
}

/**
 * Runs the audit and refuses a partial result, which would read as "fixed" or "clean".
 *
 * @param target - Folder and module filter
 * @param extra - `failOn` or `noIgnore`
 * @returns The full report, never truncated
 * @throws When the audit, or one of its modules, could not run
 */
export async function runAudit(target: Target, extra: Pick<AgentAuditOptions, "failOn" | "noIgnore"> = {}): Promise<AgentReport> {
  const full = await runAuditForAgent({ projectRoot: target.folder, modules: target.modules, osv: target.osv, ...extra });
  const report = aboutProject(full, extra.failOn);
  if (!report.ok) {
    const failed = report.modules.filter((m) => m.status === "error").map((m) => m.name);
    const why = report.error ?? (failed.length > 0 ? `these modules failed: ${failed.join(", ")}` : "a scanner failed");
    throw new Error(`The audit could not run (${why}). This does not mean the project is clean.`);
  }
  // A mistyped name runs nothing and would read as a clean project
  const unknown = (target.modules ?? []).filter((wanted) => !report.modules.some((m) => m.name.toLowerCase().includes(wanted.toLowerCase())));
  if (unknown.length > 0) {
    throw new Error(`No module ran for ${clean(unknown.join(", "))}. Take the names from muraqib_context ("scan" also needs osv). This does not mean the project is clean.`);
  }
  return report;
}
