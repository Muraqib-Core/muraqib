import { statusForIssues } from "../core/base-guard.js";
import type { AuditResult } from "../core/types.js";
import { filterIgnored } from "../utils/muraqib-ignore.js";

/** What `.muraqibignore` hid from a report. */
export interface IgnoredSummary {
  /** Number of issues dropped. */
  issues: number;
  /** Number of distinct files those issues were in. */
  files: number;
}

/**
 * Drops every issue whose file is listed in `<projectRoot>/.muraqibignore` from all results, once,
 * after the guards ran. A result that lost issues gets the status its remaining issues imply (a scan
 * result keeps its status and `scan` metadata). Issues without a file are never dropped. Without an
 * ignore file the results are returned unchanged.
 *
 * @param projectRoot - Project root holding `.muraqibignore`
 * @param results - Results of every module
 * @returns The filtered results and how much was hidden
 */
export function applyMuraqibIgnore(projectRoot: string, results: readonly AuditResult[]): { results: AuditResult[]; ignored: IgnoredSummary } {
  const files = new Set<string>();
  let dropped = 0;
  const filtered = results.map((result) => {
    const kept = new Set(filterIgnored(projectRoot, result.issues, (issue) => issue.location?.file));
    if (kept.size === result.issues.length) return result;
    for (const issue of result.issues) {
      if (kept.has(issue)) continue;
      dropped += 1;
      if (issue.location?.file !== undefined) files.add(issue.location.file);
    }
    const issues = result.issues.filter((issue) => kept.has(issue));
    return { ...result, issues, ...(result.scan === undefined ? { status: statusForIssues(issues) } : {}) };
  });
  return { results: filtered, ignored: { issues: dropped, files: files.size } };
}
