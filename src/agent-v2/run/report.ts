import { sanitizeForDisplay } from "../../utils/safe-output.js";
import type { AgentIssue, AgentSeverity } from "../../agent/types.js";
import { redactText } from "../explain/redact.js";
import type { FixOutcome, FixSessionResult } from "../fix/session.js";
import { acceptanceWord, auditOnlyNote, checksLine, notCheckedSummary, testGateLine } from "../fix/layers.js";
import type { AgentPlan } from "../types.js";
import { attribution, suppressedSentence, suppressionTotals } from "../fix/suppress.js";
import { SEVERITIES, behaviorNote, leftForYou, secretAdvice, severityCounts } from "./summary.js";

/** What happened in one `muraqib-agent run`; the Markdown report is written from it. */
export interface RunReportData {
  projectRoot: string;
  /** `dry-run`: stopped after the verified list. `applied`: fixes were applied on `branch`. `declined`: nothing changed. */
  outcome: "dry-run" | "applied" | "declined" | "nothing-to-fix" | "blocked";
  planBefore: AgentPlan;
  /** The verification run on the temp copy (step 2). */
  dry?: FixSessionResult | undefined;
  /** The apply run on the real project (step 4). */
  applied?: FixSessionResult | undefined;
  branch?: string | undefined;
  previous?: string | undefined;
  /** The re-audit of the real, changed project (step 5). */
  planAfter?: AgentPlan | undefined;
  /** Issues that exist after the fixes and not before. */
  introduced: readonly AgentIssue[];
  /** Why the run did not apply anything, when it was blocked. */
  note?: string | undefined;
}

const fence = (text: string): string => `\`${text}\``;

function table(before: Record<AgentSeverity, number>, after: Record<AgentSeverity, number> | undefined): string[] {
  const rows = SEVERITIES.map((s) => `| ${s} | ${before[s]} | ${after === undefined ? "-" : after[s]} |`);
  return ["| Severity | Before | After |", "|---|---|---|", ...rows];
}

function fixItem(outcome: FixOutcome): string[] {
  const files = [...new Set(outcome.fix.edits.map((e) => e.file))].map(fence).join(", ");
  const note = behaviorNote(outcome);
  return [`- ${outcome.fix.title} (${files})`, ...(outcome.checks === undefined ? [] : [`  - ${checksLine(outcome.checks)}`]), ...(note === undefined ? [] : [`  - Behavior: ${note}`]), ...outcome.fix.warnings.map((w) => `  - Warning: ${w}`)];
}

/** The test layer's line for the summary (what ran and what it cost, or why it did not run). */
function testSummary(data: RunReportData): string[] {
  const gate = (data.applied ?? data.dry)?.testGate;
  return gate === undefined ? [] : [`- ${testGateLine(gate)}`];
}

/** ` (5 fewer: 3 from fixes, 2 hidden by suppression, not fixed)` when findings were suppressed, else nothing. */
function splitNote(data: RunReportData): string {
  if (data.planAfter === undefined) return "";
  const split = attribution(data.planBefore.summary.total, data.planAfter.summary.total, suppressionTotals(data.applied?.suppressions).suppressed);
  return split === undefined ? "" : ` (${split})`;
}

function suppressedSection(data: RunReportData): string[] {
  const all = data.applied?.suppressions ?? data.dry?.suppressions;
  if (all === undefined) return [];
  const lines = all.map((o) => `- [${o.status === "verified" ? acceptanceWord(o.checks) : o.status}] ${o.fix.title}${o.note === undefined ? "" : ` (${o.note})`}`);
  return section("Suppressed with muraqib-ignore-secret (not fixed)", lines.length === 0 ? ["None."] : lines);
}

function section(title: string, body: readonly string[]): string[] {
  return [`## ${title}`, "", ...body, ""];
}

function appliedSection(data: RunReportData): string[] {
  const done = (data.applied ?? data.dry)?.outcomes.filter((o) => o.status === "applied" || o.status === "verified") ?? [];
  const heading = data.outcome === "applied" ? "Applied fixes" : "Accepted fixes (not applied)";
  return section(heading, done.length === 0 ? ["None."] : [...done.flatMap(fixItem), ...notCheckedSummary(done.map((o) => o.checks)).map((line) => `- ${line}`)]);
}

function rejectedSection(data: RunReportData): string[] {
  const rejected = [...(data.dry?.outcomes ?? []), ...(data.applied?.outcomes ?? [])].filter((o) => o.status === "rejected");
  const seen = new Set<string>();
  const lines = rejected.flatMap((o) => (seen.has(`${o.fix.id}`) ? [] : (seen.add(o.fix.id), [`- ${o.fix.title}: ${o.note ?? "rejected by the verification"}`])));
  return section("Rejected fixes", lines.length === 0 ? ["None."] : lines);
}

function leftSection(data: RunReportData): string[] {
  const plan = data.planAfter ?? data.planBefore;
  const { listed, unexplained } = leftForYou(plan);
  const lines = listed.map((i) => `- [${i.severity}] ${i.code}${i.file === undefined ? "" : ` (${fence(i.file)})`}: ${i.note}`);
  if (unexplained > 0) lines.push(`- ${unexplained} more manual item(s) without a specific reason: run ${fence("muraqib-agent plan")}`);
  const decisions = (data.dry?.decisions ?? []).map((d) => `- Decision needed: ${d.question} (${d.options.map((o) => `--choose ${d.issueId}=${o.key}`).join(" or ")})`);
  const rotate = data.applied === undefined && data.dry === undefined ? [] : secretAdvice((data.applied ?? data.dry) as FixSessionResult).map((w) => `- ${w}`);
  const all = [...lines, ...decisions, ...rotate];
  return section("Left for you", all.length === 0 ? ["Nothing."] : all);
}

function reviewSection(data: RunReportData): string[] {
  const commands: string[] = [];
  if (data.branch !== undefined && data.previous !== undefined) {
    commands.push(
      "git status && git diff   # review: the changes are not committed (new files only show in git status)",
      `git add -A && git commit   # keep them, then: git diff ${data.previous}..${data.branch}`,
      `git restore . && git clean -fd && git switch ${data.previous}   # undo (then: git branch -D ${data.branch})`
    );
  }
  commands.push("muraqib-agent pr-description   # PR text from a fresh verification");
  return section("Commands", ["```bash", ...commands, "```"]);
}

/**
 * The Markdown report of a `run`: summary, applied and rejected fixes, what is left, a before/after table and the
 * commands to review and undo. Built only from titles, files, counts and warnings, and passed through the same
 * redaction the explainer uses, so no secret value can appear in it.
 *
 * @param data - What the run did
 * @returns Markdown text
 */
export function buildRunReport(rawData: RunReportData): string {
  const data = sanitizeForDisplay(rawData);
  const before = severityCounts(data.planBefore);
  const after = data.planAfter === undefined ? undefined : severityCounts(data.planAfter);
  const applied = (data.applied?.outcomes ?? []).filter((o) => o.status === "applied").length;
  const verified = (data.dry?.outcomes ?? []).filter((o) => o.status === "verified").length;
  const summary = [
    `- Project: ${fence(data.projectRoot)}`,
    `- Result: ${data.outcome}${data.branch === undefined ? "" : ` on branch ${fence(data.branch)}`}`,
    `- Accepted fixes: ${verified}${auditOnlyNote((data.dry?.outcomes ?? []).filter((o) => o.status === "verified").map((o) => o.checks))}; applied: ${applied}`,
    ...testSummary(data),
    `- Issues: ${data.planBefore.summary.total} -> ${data.planAfter === undefined ? "not re-audited" : data.planAfter.summary.total}${splitNote(data)}`,
    ...(data.applied?.suppressions === undefined && data.dry?.suppressions === undefined ? [] : [`- Hidden: ${suppressedSentence(suppressionTotals(data.applied?.suppressions).suppressed)}`]),
    ...(data.note === undefined ? [] : [`- Note: ${data.note}`]),
  ];
  const introduced = data.introduced.length === 0 ? ["None."] : [`**${data.introduced.length} new issue(s) appeared after the fixes. Undo with: ${fence(`git restore . && git clean -fd && git switch ${data.previous ?? "<previous branch>"}`)}**`, ...data.introduced.map((i) => `- [${i.severity}] ${i.code}${i.file === undefined ? "" : ` (${fence(i.file)})`}`)];
  const text = [
    "# muraqib-agent run report",
    "",
    ...section("Summary", summary),
    ...appliedSection(data),
    ...suppressedSection(data),
    ...rejectedSection(data),
    ...section("New issues after the fixes", introduced),
    ...leftSection(data),
    ...section("Before / after", table(before, after)),
    ...reviewSection(data),
  ].join("\n");
  return `${redactText(text).trimEnd()}\n`;
}
