import { readFileSync } from "node:fs";
import type { AgentIssue } from "../../agent/types.js";
import { SECRET_IGNORE_MARKER } from "../../core/secret-guard.js";
import { falsePositiveReason } from "./fixers/secrets-to-env.js";
import { linkRefusal, resolveInside } from "./project-copy.js";
import type { FixOutcome } from "./session.js";
import type { ProposedFix } from "./types.js";

/** Files whose language has `//` comments, so a trailing marker cannot change what the code does. */
const COMMENT_EXTENSIONS = /\.(?:[cm]?[jt]s|[jt]sx)$/i;

/** Class of the fixes made here. Not a plan class: the planner never assigns it, only `--offer-ignore-secret` creates them. */
export const SUPPRESS_CLASS = "secret-ignore" as const;

/** A finding the plan calls a likely false positive, and the one-line suppression that hides it. */
export interface Suppression {
  /** The suppression as an ordinary verified-and-confirmed fix. It changes one line and nothing else. */
  fix: ProposedFix;
  /** Why the plan calls it a likely false positive (the same text the `why:` line shows). */
  because: string;
}

/**
 * True when appending `// <marker>` to `line` cannot change the code: the line is not inside an open template literal,
 * block comment or backslash continuation, and does not end in a way a comment cannot follow.
 */
function canTakeTrailingComment(line: string): boolean {
  if ((line.match(/`/g) ?? []).length % 2 === 1) return false;
  if (line.includes("/*") && !line.includes("*/")) return false;
  return !/\\\s*$/.test(line) && !line.includes(SECRET_IGNORE_MARKER);
}

/**
 * Builds the suppression of one finding, or says why none can be made. The finding must be a likely false positive
 * (see {@link falsePositiveReason}); nothing else is ever suppressed. The edit appends ` // muraqib-ignore-secret` to
 * that one line (before a `\r` of a CRLF file), so every other byte stays.
 *
 * @param issue - A `secret-guard` issue
 * @param projectRoot - The working project
 * @returns The suppression, or the reason there is none (`string`)
 */
export function suppressionFor(issue: AgentIssue, projectRoot: string): Suppression | string {
  if (issue.module !== "secret-guard" || !issue.code.startsWith("SECRET_") || issue.file === undefined || issue.line === undefined) return "not a secret finding with a file and line";
  const file = issue.file.replaceAll("\\", "/");
  if (!COMMENT_EXTENSIONS.test(file)) return `${file} is not a JavaScript or TypeScript file, so a // comment is not safe to add`;
  let source: string;
  try {
    const refusal = linkRefusal(projectRoot, file);
    if (refusal !== undefined) return refusal;
    source = readFileSync(resolveInside(projectRoot, file), "utf-8");
  } catch {
    return `cannot read ${file}`;
  }
  const because = falsePositiveReason(issue, source);
  if (because === undefined) return "the plan does not call this a likely false positive, so it is never suppressed";
  const lines = source.split("\n");
  const raw = lines[issue.line - 1];
  if (raw === undefined) return `line ${issue.line} not found in ${file}`;
  const cr = raw.endsWith("\r") ? "\r" : "";
  const line = cr === "" ? raw : raw.slice(0, -1);
  if (!canTakeTrailingComment(line)) return `line ${issue.line} of ${file} cannot take a trailing comment safely: add ${SECRET_IGNORE_MARKER} by hand`;
  lines[issue.line - 1] = `${line} // ${SECRET_IGNORE_MARKER}${cr}`;
  const title = `Suppress ${file}:${issue.line} with ${SECRET_IGNORE_MARKER} (hides the finding, does not fix it)`;
  return {
    because,
    fix: {
      id: `${SUPPRESS_CLASS}|${title}`,
      fixClass: SUPPRESS_CLASS,
      title,
      resolves: [issue.id],
      edits: [{ file, content: lines.join("\n") }],
      warnings: [`This only hides the finding: the code is unchanged. If the value is a real credential, rotate it and move it to the environment instead. (${because})`],
      removesSecret: false,
    },
  };
}

/** What `--offer-ignore-secret` did, in numbers that are never mixed with the fixes. */
export interface SuppressionTotals {
  /** Findings now hidden by a marker in the project: hidden, not fixed. */
  suppressed: number;
  /** Findings that could be hidden but were not written (propose mode, or no confirmation). */
  offered: number;
}

/**
 * Counts findings, not fixes: a suppression resolves exactly the finding it names.
 *
 * @param outcomes - {@link FixSessionResult.suppressions}
 * @returns How many findings were suppressed, and how many were only offered
 */
export function suppressionTotals(outcomes: readonly FixOutcome[] | undefined): SuppressionTotals {
  const count = (status: FixOutcome["status"]): number => (outcomes ?? []).filter((o) => o.status === status).reduce((sum, o) => sum + o.fix.resolves.length, 0);
  return { suppressed: count("applied"), offered: count("verified") + count("declined") };
}

/** `1 finding`, `2 findings`. */
function findings(n: number): string {
  return `${n} ${n === 1 ? "finding" : "findings"}`;
}

/** The sentence every output uses for hidden findings, so it reads the same in the terminal, the report and the PR text. */
export function suppressedSentence(n: number): string {
  return `${findings(n)} suppressed with ${SECRET_IGNORE_MARKER} (not fixed)`;
}

/**
 * How a change in the issue count splits between fixes and suppressions, or `undefined` when nothing was suppressed (the
 * plain "N -> M" line is then unchanged). A score that improves because findings were hidden says so.
 *
 * @param before - Issues before
 * @param after - Issues after
 * @param suppressed - Findings suppressed
 * @returns For example `5 fewer: 3 from fixes, 2 hidden by suppression, not fixed`
 */
export function attribution(before: number, after: number, suppressed: number): string | undefined {
  if (suppressed === 0) return undefined;
  const change = before - after;
  if (change <= 0) return `${suppressed} hidden by suppression, not fixed; the count did not drop`;
  const hidden = Math.min(suppressed, change);
  return `${change} fewer: ${change - hidden} from fixes, ${hidden} hidden by suppression, not fixed`;
}
