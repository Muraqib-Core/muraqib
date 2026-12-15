import { realpathSync } from "node:fs";
import { relative, resolve } from "node:path";
import type { AgentIssue } from "../../agent/types.js";
import { collectIssues } from "../planner.js";
import { COPY_FOLDER_PREFIX, applyEdits, copyProject, removeCopy } from "./project-copy.js";
import type { ProposedFix } from "./types.js";

/** Injectable dependencies of {@link verifyFix}. */
export interface VerifyDeps {
  /** Produces the issue list of a project folder. Defaults to the real audit; tests inject a fake. */
  collect?: ((projectRoot: string) => Promise<AgentIssue[]>) | undefined;
  /**
   * Issues already known for the exact tree being verified; skips the baseline audit. Callers must
   * only pass a list measured on that same tree, unchanged since, and under copy conditions (no `.git`).
   */
  baseline?: readonly AgentIssue[] | undefined;
}

/** Verdict of re-auditing a fixed copy: accepted (with the count resolved) or rejected with the offending issue keys. */
export type VerifyOutcome =
  | { accepted: true; resolved: number }
  | { accepted: false; reason: string; stillPresent: string[]; introduced: string[] };

/**
 * Modules whose findings measure the machine or the network, not the code, so two audits of the same tree can
 * disagree on them (the heap is fuller after a long run, a server answers slower). They are left out of the
 * "no new issue" comparison and nowhere else: a targeted issue is always checked, and every static guard stays strict.
 *
 * - `memory-guard`: `MEMORY_*` read `process.memoryUsage()` and the V8 heap of the auditing process itself.
 * - `network-latency-guard`: `NETWORK_*` time a real request (only run with a URL, which verification never passes).
 */
export const ENVIRONMENT_DEPENDENT_MODULES: ReadonlySet<string> = new Set(["memory-guard", "network-latency-guard"]);

/** Every way the audited root can be written in an issue: absolute, real path and relative to the working directory. */
function rootForms(root: string): string[] {
  const absolute = resolve(root);
  const forms = new Set<string>([absolute]);
  try {
    forms.add(realpathSync(absolute));
  } catch {
    // The folder is gone or unreadable: only the plain forms are used.
  }
  for (const form of [...forms]) {
    const fromCwd = relative(process.cwd(), form);
    if (fromCwd !== "") forms.add(fromCwd);
  }
  return [...forms].sort((a, b) => b.length - a.length);
}

/** A pattern for `form` in which `/` and `\` match each other, so Windows and POSIX spellings of one path are the same. */
function pathPattern(form: string): RegExp {
  const escaped = form.replace(/[.*+?^${}()|[\]\\]/g, (ch) => (ch === "\\" ? "/" : `\\${ch}`));
  const separators = escaped.replace(/\//g, "[\\\\/]");
  return new RegExp(`${separators}(?:[\\\\/]|$)`, process.platform === "win32" ? "gi" : "g");
}

/**
 * Removes the audited folder from `text`, so an issue reads the same whether the audit ran on the project or on a
 * temp copy of it: some guards write paths relative to the working directory (`../../tmp/muraqib-agent-copy-X/a.png`).
 */
function withoutRoot(text: string, root: string): string {
  const named = rootForms(root).reduce((current, form) => current.replace(pathPattern(form), ""), text);
  return named.replace(ANY_COPY_FOLDER, "");
}

/**
 * Any temp copy, whichever it is: the issues of a round may have been measured in a copy that is already deleted
 * (the previous verification's), so the folder this call audits is not the only one that can appear in them.
 * Matches the folder and the path in front of it (`../../../tmp/`, `C:\\Temp\\`) up to the next separator.
 */
const ANY_COPY_FOLDER = new RegExp(`(?:[A-Za-z]:)?[^\\s'"()<>|]*?${COPY_FOLDER_PREFIX}[\\w-]+(?:[\\\\/]|$)`, "g");

/**
 * Identity of an issue that survives unrelated edits: line numbers move when code is inserted,
 * so they are stripped from the message and ignored. Percentages are replaced too: some v1 messages
 * carry a live measurement (the memory guard reports "Heap fragmentation risk: 87.2% used" from the
 * running process), which differs between two audits of the same tree and would make a correct fix
 * look like it introduced a new issue.
 *
 * With `root` (the folder that was audited) the folder itself is removed from the file and the message, and path
 * separators are unified, so the same issue found in the project and in its temp copy has the same key.
 */
export function stableKey(issue: AgentIssue, root?: string): string {
  const here = (text: string): string => (root === undefined ? text : withoutRoot(text, root));
  const located = here(issue.message);
  // When the folder was in the text, the path that follows it is spelled the same on every platform.
  const spelled = located === issue.message ? located : located.replace(/\\/g, "/");
  const message = spelled
    .replace(/:\d+(?::\d+)?\b/g, "")
    .replace(/\bline \d+\b/gi, "line")
    .replace(/\d+(?:\.\d+)?\s*%/g, "N%");
  const file = root === undefined ? (issue.file ?? "") : here(issue.file ?? "").replace(/\\/g, "/");
  return [issue.module, issue.code, file, message].join("|");
}

function countKeys(issues: readonly AgentIssue[], root: string, skip: (issue: AgentIssue) => boolean): Map<string, number> {
  const counts = new Map<string, number>();
  for (const issue of issues) {
    if (skip(issue)) continue;
    const key = stableKey(issue, root);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * Stale-baseline guard: a baseline that does not contain every issue the fix claims to resolve was
 * not measured on this tree, so it is dropped and the caller re-audits as before.
 */
function usableBaseline(baseline: readonly AgentIssue[] | undefined, fix: ProposedFix): readonly AgentIssue[] | undefined {
  if (baseline === undefined) return undefined;
  const ids = new Set(baseline.map((issue) => issue.id));
  return fix.resolves.every((id) => ids.has(id)) ? baseline : undefined;
}

async function defaultCollect(projectRoot: string): Promise<AgentIssue[]> {
  const collected = await collectIssues(projectRoot);
  if (!collected.ok) throw new Error(collected.error);
  return collected.issues;
}

/**
 * Decides whether a fix is real. The project is copied to a temp folder, the edits are applied
 * there, the audit is re-run, and the fix is accepted only when
 *  1. every issue it claims to resolve is gone, and
 *  2. no issue appears that was not there before (a count per issue never goes up).
 * The baseline is measured on a copy too (unless `deps.baseline` is given), so both audits see the same conditions.
 * The real project is never touched. A crash while verifying counts as a rejection.
 */
export async function verifyFix(projectRoot: string, fix: ProposedFix, deps: VerifyDeps = {}): Promise<VerifyOutcome> {
  return (await verifyFixDetailed(projectRoot, fix, deps)).outcome;
}

/** Verdict of {@link verifyFixDetailed} plus the issues found on the fixed copy (absent when verification crashed). */
export interface DetailedVerification {
  outcome: VerifyOutcome;
  after?: AgentIssue[];
}

/**
 * Same decision as {@link verifyFix}, but also returns the after-fix issue list so a caller that
 * then applies the very same edits can reuse it instead of auditing again.
 *
 * `deps.baseline` replaces the baseline audit. It must be the issue list of exactly the tree at
 * `projectRoot`, measured under the same conditions as a copy (no `.git`); the caller guarantees that.
 */
export async function verifyFixDetailed(projectRoot: string, fix: ProposedFix, deps: VerifyDeps = {}): Promise<DetailedVerification> {
  const collect = deps.collect ?? defaultCollect;
  const copy = copyProject(projectRoot);
  try {
    const baseline = usableBaseline(deps.baseline, fix);
    const before = baseline ?? (await collect(copy));
    // The baseline was measured on the tree at `projectRoot`, a fresh one on `copy`; each is read against its own folder.
    const beforeRoot = baseline === undefined ? copy : projectRoot;
    applyEdits(copy, fix.edits);
    const after = await collect(copy);

    const targetIds = new Set(fix.resolves);
    const skip = (issue: AgentIssue): boolean => ENVIRONMENT_DEPENDENT_MODULES.has(issue.module) && !targetIds.has(issue.id);
    const beforeCounts = countKeys(before, beforeRoot, skip);
    const afterCounts = countKeys(after, copy, skip);
    const targets = new Map<string, number>();
    for (const issue of before) {
      if (!targetIds.has(issue.id)) continue;
      const key = stableKey(issue, beforeRoot);
      targets.set(key, (targets.get(key) ?? 0) + 1);
    }

    const stillPresent: string[] = [];
    for (const [key, count] of targets) if ((afterCounts.get(key) ?? 0) > (beforeCounts.get(key) ?? 0) - count) stillPresent.push(key);

    const introduced: string[] = [];
    for (const [key, count] of afterCounts) {
      if (!targets.has(key) && count > (beforeCounts.get(key) ?? 0)) introduced.push(key);
    }

    if (stillPresent.length > 0) return { outcome: { accepted: false, reason: "the issue is still reported after the fix", stillPresent, introduced }, after };
    if (introduced.length > 0) return { outcome: { accepted: false, reason: "the fix introduces new issues", stillPresent, introduced }, after };
    return { outcome: { accepted: true, resolved: targetIds.size }, after };
  } catch (error) {
    return { outcome: { accepted: false, reason: `verification failed: ${error instanceof Error ? error.message : "unknown error"}`, stillPresent: [], introduced: [] } };
  } finally {
    removeCopy(copy);
  }
}
