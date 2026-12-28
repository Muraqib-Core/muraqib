/**
 * What happened between two audits of the same folder.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { AgentIssue, AgentReport } from "@muraqib/core";
import { readAnalysable, type IgnoreComment, type IgnoreState } from "./ignores.js";

/** One audit kept in memory: what is reported, what would be reported without ignoring, and the ignore comments. */
export interface Snapshot {
  visible: AgentReport;
  all: AgentReport;
  ignores: IgnoreState;
}

export interface Comparison {
  fixed: AgentIssue[];
  introduced: AgentIssue[];
  remaining: AgentIssue[];
  /** Still in the code (or added to it), but silenced. */
  hidden: Array<AgentIssue & { reason: string }>;
  /** Gone because the file is gone. */
  fileRemoved: AgentIssue[];
  /** Gone, but the module or the file was not analysed this time. */
  unverified: AgentIssue[];
  newIgnoreComments: Array<Omit<IgnoreComment, "key">>;
  ignoreFileChanged: boolean;
}

/** In CI the core keeps reporting a critical secret that has an ignore comment, and says so at the end of the message. */
const REFUSED_NOTE = / \(muraqib-ignore-secret does not suppress [^)]*\)$/;

/** Identity without line numbers, so code that moved is not "fixed" and "introduced" at once. */
function identity(issue: AgentIssue): string {
  const message = issue.message.replace(REFUSED_NOTE, "").replace(/\bline\s+\d+/gi, "line N").replace(/(\.[A-Za-z]+):\d+(?::\d+)?/g, "$1");
  return [issue.module, issue.code, issue.file ?? "", message].join("\u0000");
}

/** Returns a function that uses up one occurrence of a key, so identical findings are counted. */
function counter(keys: readonly string[]): (key: string) => boolean {
  const left = new Map<string, number>();
  for (const key of keys) left.set(key, (left.get(key) ?? 0) + 1);
  return (key) => {
    const count = left.get(key) ?? 0;
    left.set(key, count - 1);
    return count > 0;
  };
}

/**
 * Compares a new audit with the baseline one.
 *
 * @param folder - Real path of the audited folder
 * @param before - The baseline
 * @param after - The audit made now
 * @returns Every baseline finding in one group, plus the new findings and new ignores
 */
export function compare(folder: string, before: Snapshot, after: Snapshot): Comparison {
  const wasThere = counter(before.visible.issues.map(identity));
  const stillVisible = counter(after.visible.issues.map(identity));
  const introduced: AgentIssue[] = [];
  const remaining: AgentIssue[] = [];
  for (const issue of after.visible.issues) {
    if (wasThere(identity(issue))) remaining.push(issue);
    // The core's note that a secret was silenced is not a new problem: the secret itself is listed under `hidden`
    else if (issue.code !== "SECRET_SUPPRESSED") introduced.push(issue);
  }

  const known = counter(before.ignores.comments.map((c) => c.key));
  const added = after.ignores.comments.filter((c) => !known(c.key));
  const silencedFiles = new Set(added.map((c) => c.file));

  // Findings of the unfiltered run that the normal run does not show
  const shown = counter(after.visible.issues.map(identity));
  const silenced = after.all.issues.filter((issue) => !shown(identity(issue)));
  const takeSilenced = counter(silenced.map(identity));

  const modules = new Set(after.visible.modules.map((m) => m.name));
  const result: Comparison = {
    fixed: [],
    introduced,
    remaining,
    hidden: [],
    fileRemoved: [],
    unverified: [],
    newIgnoreComments: added.map(({ file, line, marker }) => ({ file, line, marker })),
    ignoreFileChanged: before.ignores.ignoreFile !== after.ignores.ignoreFile,
  };
  for (const issue of before.visible.issues) {
    if (stillVisible(identity(issue))) continue;
    const path = issue.file === undefined ? undefined : resolve(folder, issue.file);
    if (takeSilenced(identity(issue))) result.hidden.push({ ...issue, reason: "still found when ignores are disregarded" });
    else if (issue.file !== undefined && silencedFiles.has(issue.file)) result.hidden.push({ ...issue, reason: "a new ignore comment is in this file" });
    else if (!modules.has(issue.module)) result.unverified.push(issue);
    else if (path !== undefined && !existsSync(path)) result.fileRemoved.push(issue);
    else if (path !== undefined && readAnalysable(path) === undefined) result.unverified.push(issue);
    else result.fixed.push(issue);
  }

  // A new finding that was silenced as soon as it was written
  const older = counter(before.all.issues.map(identity));
  for (const issue of silenced) {
    if (!older(identity(issue))) result.hidden.push({ ...issue, reason: "new finding, silenced" });
  }
  return result;
}
