/**
 * The baseline audits of one server process. Nothing is written to disk.
 */
import type { AgentReport } from "@muraqib/core";
import { runAudit, type Target } from "./audit.js";
import type { Snapshot } from "./compare.js";
import { readIgnores } from "./ignores.js";

export type Session = Map<string, Snapshot>;

/**
 * The key a baseline is stored under: the same folder, modules and `osv`.
 *
 * @param target - Folder and filters
 * @returns The key
 */
export function sessionKey(target: Target): string {
  return JSON.stringify([target.folder, [...(target.modules ?? [])].sort(), target.osv]);
}

/**
 * Records the folder with and without ignores, and its ignore comments.
 *
 * @param target - Folder and filters
 * @param visible - A report of this target made just now, to avoid running it again
 * @returns The snapshot
 */
export async function takeSnapshot(target: Target, visible?: AgentReport): Promise<Snapshot> {
  return {
    visible: visible ?? (await runAudit(target)),
    all: await runAudit(target, { noIgnore: true }),
    ignores: readIgnores(target.folder),
  };
}
