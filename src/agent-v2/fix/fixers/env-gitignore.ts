import type { AgentIssue } from "../../../agent/types.js";
import { runGit, globToRegExp } from "../../../core/helpers/git-protection.js";
import { ENV_FILE_PATTERN, ENV_TEMPLATE_PATTERN } from "../../../core/helpers/env-parser.js";
import type { PlanStep } from "../../types.js";
import { linkRefusal, readIfExists } from "../project-copy.js";
import type { FixContext, Fixer, FixerResult } from "../types.js";

const GITIGNORE = ".gitignore";

/** What git says about one file of the real project. */
export type TrackState = "tracked" | "untracked" | "no-git";

/**
 * Asks git, in `root`, whether `file` is tracked (in the index). `no-git` covers a folder that is not a work tree,
 * a missing `git` program and any answer that is neither "yes" nor "no". Must be asked of the REAL project: the
 * temporary copy used for verification has no `.git`, so every file looks untracked there.
 *
 * @param root - The real project root
 * @param file - Project-relative file, `/` separated
 * @returns `tracked`, `untracked` or `no-git`
 */
export function trackStateOf(root: string, file: string): TrackState {
  const inside = runGit(["rev-parse", "--is-inside-work-tree"], root);
  if (inside.status !== 0 || inside.stdout.trim() !== "true") return "no-git";
  const listed = runGit(["ls-files", "--error-unmatch", "--", file], root);
  if (listed.status === 0) return "tracked";
  return listed.status === 1 ? "untracked" : "no-git";
}

/** `\.env` and `./.env` become `.env`, whatever the platform wrote. */
function normalise(file: string): string {
  return file.split("\\").join("/").replace(/^(?:\.\/)+/, "");
}

/** A line of `.gitignore` as a pattern: trimmed, no leading `/`; comments and blanks are `undefined`. */
function patternOf(rawLine: string): string | undefined {
  const line = rawLine.trim();
  return line === "" || line.startsWith("#") ? undefined : line;
}

/** True when `.gitignore` already lists `file` itself (`.env`, `/.env`), so adding it again would duplicate it. */
function listsFile(gitignore: string, file: string): boolean {
  return gitignore.split(/\r?\n/).some((raw) => {
    const line = patternOf(raw);
    return line !== undefined && line.replace(/^\//, "") === file;
  });
}

/** True when a negation pattern (`!.env`, `!.env*`) of `.gitignore` matches `file`: the owner wants it tracked or visible. */
function negates(gitignore: string, file: string): boolean {
  return gitignore.split(/\r?\n/).some((raw) => {
    const line = patternOf(raw);
    if (line === undefined || !line.startsWith("!")) return false;
    const pattern = line.slice(1).replace(/^\//, "");
    return pattern !== "" && globToRegExp(pattern).test(file);
  });
}

/** The advice for a tracked file: untracking is the owner's step, and the values are already in history. */
function trackedAdvice(file: string): string {
  return `${file} is tracked by git, so adding it to .gitignore would not untrack it. Run "git rm --cached ${file}" yourself (the agent never runs it), commit, and treat every value in it as leaked: rotate those secrets, they stay in git history`;
}

/** Why no fix is possible for a file, or `undefined` when adding it to `.gitignore` is safe and provable. */
function reasonFor(file: string, workRoot: string, originalRoot: string): string | undefined {
  const name = file.slice(file.lastIndexOf("/") + 1);
  if (!ENV_FILE_PATTERN.test(name) || ENV_TEMPLATE_PATTERN.test(name)) return `${file} is not a local environment file (templates such as .env.example are meant to be committed)`;
  const state = trackStateOf(originalRoot, file);
  if (state === "tracked") return trackedAdvice(file);
  if (state === "no-git") return `the folder is not a git repository (or git is not available), so the agent cannot tell whether ${file} is already committed: add it to .gitignore by hand once you know it is not`;
  if (file.includes("/")) return `${file} is not in the project root: add it to the right .gitignore by hand`;
  const refusal = linkRefusal(originalRoot, GITIGNORE) ?? linkRefusal(workRoot, GITIGNORE);
  if (refusal !== undefined) return refusal;
  const gitignore = readIfExists(workRoot, GITIGNORE) ?? "";
  if (negates(gitignore, file)) return `.gitignore has a negation pattern (!) that re-includes ${file}: remove it or add the entry by hand, the agent does not override your rule`;
  if (listsFile(gitignore, file)) return `.gitignore already lists ${file} but git still does not ignore it (a later negation or a nested rule): check it by hand`;
  return undefined;
}

/** `.gitignore` with `names` appended: content, line endings (CRLF or LF) and the final newline are kept; nothing is duplicated. */
export function appendIgnoreEntries(existing: string | undefined, names: readonly string[]): string {
  const have = existing ?? "";
  const eol = have.includes("\r\n") ? "\r\n" : "\n";
  const fresh = names.filter((name, i) => names.indexOf(name) === i && !listsFile(have, name));
  if (fresh.length === 0) return have;
  const base = have === "" || have.endsWith("\n") ? have : `${have}${eol}`;
  return `${base}${fresh.map((name) => `${name}${eol}`).join("")}`;
}

/**
 * Fixer for `CONFIG_EXPOSED_SECRET` (`config-guard`: a `.env`-style file with real-looking values that git does not
 * ignore). It adds the exposed file names to `.gitignore` (created when missing), in ONE grouped fix, and only when that
 * is safe and provable:
 * - the file is NOT tracked by git, decided on the real project (`originalRoot`), never on the verification copy
 *   (which has no `.git`, so a tracked file would look untracked there and the verification gate alone would accept the fix);
 * - `.gitignore` has no negation (`!.env`) matching it and does not already list it;
 * - it is a local env file in the project root, never `.env.example`, `.env.sample` or `.env.template`.
 *
 * A tracked file stays manual with the advice to run `git rm --cached` (the agent never runs it) and to rotate the
 * secrets, which stay in history. A folder that is not a git repository stays manual too. No secret value is read or printed.
 */
export class EnvGitignoreFixer implements Fixer {
  readonly fixClass = "env-gitignore" as const;

  handles(issue: AgentIssue): boolean {
    return issue.module === "config-guard" && issue.code === "CONFIG_EXPOSED_SECRET";
  }

  /**
   * Why this exposed file cannot be added to `.gitignore`, shown on the `why:` line of the plan.
   *
   * @param issue - A `CONFIG_EXPOSED_SECRET` issue
   * @param projectRoot - The working project (it may be a temporary copy)
   * @param originalRoot - The real project, where git is asked; defaults to `projectRoot`
   * @returns The reason, or `undefined` when the fix is safe
   */
  screen(issue: AgentIssue, projectRoot: string, originalRoot?: string): string | undefined {
    if (issue.file === undefined) return "the issue names no file";
    return reasonFor(normalise(issue.file), projectRoot, originalRoot ?? projectRoot);
  }

  /**
   * Proposes ONE edit that appends every safe file to `.gitignore`; the other steps are skipped with their reason.
   *
   * @param steps - Auto-fixable `env-gitignore` plan steps
   * @param context - Working root and the real project (`originalRoot`)
   * @returns One fix, plus a skip for each step that is not safe
   */
  propose(steps: readonly PlanStep[], context: FixContext): FixerResult[] {
    const original = context.originalRoot ?? context.projectRoot;
    const results: FixerResult[] = [];
    const safe: { step: PlanStep; file: string }[] = [];
    for (const step of steps) {
      const file = step.file === undefined ? undefined : normalise(step.file);
      const reason = file === undefined ? "the issue names no file" : reasonFor(file, context.projectRoot, original);
      if (file === undefined || reason !== undefined) results.push({ kind: "skip", issueId: step.issueId, reason: reason ?? "the issue names no file" });
      else safe.push({ step, file });
    }
    if (safe.length === 0) return results;
    const names = [...new Set(safe.map((s) => s.file))].sort();
    const existing = readIfExists(context.projectRoot, GITIGNORE);
    const content = appendIgnoreEntries(existing, names);
    if (content === (existing ?? "")) return [...results, ...safe.map((s): FixerResult => ({ kind: "skip", issueId: s.step.issueId, reason: "already listed in .gitignore" }))];
    const title = `Add ${names.join(", ")} to ${GITIGNORE}`;
    results.push({
      kind: "fix",
      fix: {
        id: `env-gitignore|${title}`,
        fixClass: "env-gitignore",
        title,
        resolves: safe.map((s) => s.step.issueId),
        edits: [{ file: GITIGNORE, content }],
        warnings: [`${names.join(", ")} ${names.length === 1 ? "is" : "are"} not tracked by git, so nothing was committed yet; keep it that way, and rotate a secret if it was ever pushed or shared`],
        removesSecret: false,
      },
    });
    return results;
  }
}
