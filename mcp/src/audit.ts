/**
 * One Muraqib run over a folder of the project.
 */
import { runAuditForAgent, type AgentAuditOptions, type AgentReport } from "@muraqib/core";
import { clean } from "./clean.js";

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
  const report = await runAuditForAgent({ projectRoot: target.folder, modules: target.modules, osv: target.osv, ...extra });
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
