import { sanitizeForDisplay } from "../../utils/safe-output.js";
import type { FixOutcome, FixSessionResult } from "./session.js";
import { aiLines } from "../ai-fix/cli.js";
import { acceptanceWord, auditOnlyNote, checksLine, notCheckedSummary, testGateLine } from "./layers.js";
import { attribution, suppressedSentence, suppressionTotals } from "./suppress.js";
import { TERMINAL_MARK } from "../../shared/brand.js";

/** Width of a section rule. */
const RULE_WIDTH = 60;

/** A blank line and a titled rule, so each part of the report can be found at a glance. */
function section(title: string): string[] {
  return ["", `\u2500\u2500 ${title} ${"\u2500".repeat(Math.max(2, RULE_WIDTH - title.length - 4))}`];
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function issuesLine(result: FixSessionResult, before: number, after: number): string {
  const change = after < before ? ` (${after === before - 1 ? "1 fewer" : `${before - after} fewer`})` : after === before ? " (no change)" : ` (${after - before} more)`;
  const basis = result.mode === "propose" ? ", as if every kept fix were applied" : "";
  const uncounted = result.secretFixesUncounted === true ? "; the secret fixes could not be counted" : "";
  const split = attribution(before, after, suppressionTotals(result.suppressions).suppressed);
  return `  Issues:   ${before} -> ${after}${split === undefined ? change : ` (${split})`}${basis}${uncounted}`;
}

function keptLine(result: FixSessionResult, kept: readonly FixOutcome[]): string {
  const base = `  Kept:     ${plural(kept.length, "fix", "fixes")}${auditOnlyNote(kept.map((o) => o.checks))}`;
  const notInPatch = kept.filter((o) => o.status === "verified" && o.fix.removesSecret).length;
  if (notInPatch === 0 || result.mode !== "propose") return base;
  return `${base}; ${notInPatch} of them remove${notInPatch === 1 ? "s" : ""} a secret, so ${notInPatch === 1 ? "it is" : "they are"} not in the patch file (use --apply)`;
}

/** The suppression lines of a summary: what was hidden (never counted as fixed) and what was only offered. Empty without the flag. */
function suppressionLines(result: FixSessionResult): string[] {
  if (result.suppressions === undefined) return [];
  const { suppressed, offered } = suppressionTotals(result.suppressions);
  const lines = [`  Hidden:   ${suppressedSentence(suppressed)}`];
  if (offered > 0) lines.push(`  Offered:  ${offered} more could be suppressed (${result.mode === "propose" ? "needs --apply and your confirmation; nothing was written" : "you answered no"})`);
  return lines;
}

const MAX_MANUAL_NOTES = 10;

/** The manual steps that come with a reason, so the advice (for example for a tracked `.env`) is in the fix report, not only in `plan`. */
function manualNotesBlock(result: FixSessionResult): string[] {
  const notes = result.manualNotes ?? [];
  if (notes.length === 0) return [];
  const shown = notes.slice(0, MAX_MANUAL_NOTES).map((n) => `  - ${n.file === undefined ? n.issueId : n.file}: ${n.reason}`);
  const more = notes.length > MAX_MANUAL_NOTES ? [`  ... and ${notes.length - MAX_MANUAL_NOTES} more (run muraqib-agent plan to see them all)`] : [];
  return ["", "Left for you, with the reason:", ...shown, ...more];
}

/** A note naming the files left out of the patch because a changed line holds a secret; empty when none were. */
function omittedNote(result: FixSessionResult): string[] {
  if (result.patchOmitted === undefined) return [];
  return ["", `Not in the patch file (a line they change holds a secret): ${result.patchOmitted.join(", ")} - use --apply for these`];
}

/** The before/after block that closes a `fix` report: what changed, what was kept or refused and why, what is still yours to do. */
export function formatFixSummary(result: FixSessionResult): string[] {
  const kept = result.outcomes.filter((o) => o.status === "applied" || o.status === "verified");
  const rejected = result.outcomes.filter((o) => o.status === "rejected");
  const declined = result.outcomes.filter((o) => o.status === "declined");
  const lines = ["Summary"];
  if (result.issuesBefore !== undefined && result.issuesAfter !== undefined) lines.push(issuesLine(result, result.issuesBefore, result.issuesAfter));
  lines.push(keptLine(result, kept), ...suppressionLines(result), `  Rejected: ${rejected.length}`);
  for (const o of rejected) lines.push(`     - ${o.fix.title}: ${o.note ?? "rejected by the verification"}`);
  if (declined.length > 0) lines.push(`  Declined: ${declined.length} (you answered no)`);
  const left = [
    ...(result.manualAfter === undefined ? [] : [`${result.manualAfter} manual item(s)`]),
    ...(result.decisions.length > 0 ? [plural(result.decisions.length, "decision", "decisions") + " to make"] : []),
    ...(result.skipped.length > 0 ? [`${result.skipped.length} skipped`] : []),
  ];
  lines.push(`  Left for you: ${left.length === 0 ? "nothing" : left.join(", ")}`);
  return lines;
}

/** The report lines of one fix: its status and title, the note, the audit keys it failed on, warnings and what the verify commands said. */
function outcomeLines(o: FixOutcome): string[] {
  const kept = o.status === "applied" || o.status === "verified";
  // "verified" only when every layer ran and passed; a fix kept by fewer layers is "accepted" and the checks line says which.
  const label = o.status === "verified" ? acceptanceWord(o.checks) : o.status;
  const lines = [`[${label}] ${o.fix.title}`];
  if (o.note !== undefined) lines.push(`   ${o.note}`);
  if (kept && o.checks !== undefined) lines.push(`   ${checksLine(o.checks)}`);
  if (o.verification !== undefined && !o.verification.accepted) {
    for (const key of [...o.verification.stillPresent, ...o.verification.introduced]) lines.push(`   - ${key.split("|").slice(0, 3).join(" | ")}`);
  }
  for (const warning of o.fix.warnings) lines.push(`   WARNING: ${warning}`);
  if (o.commandCheck !== undefined) {
    if (o.commandCheck.passed.length > 0) lines.push(`   verify commands passed: ${o.commandCheck.passed.join("; ")}`);
    for (const warning of o.commandCheck.warnings) lines.push(`   WARNING: ${warning}`);
  }
  if (o.commandOutput !== undefined && o.commandOutput !== "") for (const line of o.commandOutput.split("\n")) lines.push(`   | ${line}`);
  return lines;
}

/** The test layer of a session: its line (what ran, the cost, or why it did not), and what a failure means for the patch or the branch. */
function testGateLines(result: FixSessionResult): string[] {
  const gate = result.testGate;
  if (gate === undefined) return [];
  const lines = ["", `  ${testGateLine(gate)}`];
  if (gate.state !== "failed") return lines;
  for (const line of (gate.output ?? "").split("\n").filter((l) => l !== "")) lines.push(`   | ${line}`);
  lines.push(result.mode === "propose" ? "  No patch is written: the tests failed with the kept fixes, so none of them is offered." : "  WARNING: the fixes are already on the branch (uncommitted). Review them or undo with: git restore . && git clean -fd");
  return lines;
}

/** Human-readable fix report. Contains titles, files and warnings only - never a secret value. */
export function formatFixReport(rawResult: FixSessionResult, patchPath?: string): string {
  const result = sanitizeForDisplay(rawResult);
  if (!result.ok) return `Muraqib agent fix failed: ${result.error ?? "unknown error"}\n`;
  const lines: string[] = TERMINAL_MARK.map((parts, row) => ` ${parts.join("")}${row === 0 ? `   Muraqib agent fix (${result.mode})` : ""}`);
  const suppressions = result.suppressions ?? [];
  if (result.outcomes.length === 0) lines.push("", "No fixes were produced.");
  if (result.outcomes.length + suppressions.length > 0) lines.push(...section("Fixes"));
  for (const o of result.outcomes) lines.push("", ...outcomeLines(o));
  for (const o of suppressions) lines.push("", `[${o.status === "verified" ? acceptanceWord(o.checks) : o.status}] ${o.fix.title}`, ...(o.note === undefined ? [] : [`   ${o.note}`]), ...o.fix.warnings.map((w) => `   WARNING: ${w}`));
  if (result.decisions.length > 0) lines.push(...section("Your decision"));
  for (const d of result.decisions) {
    lines.push("", `Decision needed for ${d.issueId}: ${d.question}`);
    for (const option of d.options) lines.push(`   ${option.key}: ${option.label}   (--choose ${d.issueId}=${option.key})`);
  }
  for (const s of result.skipped) lines.push("", `Skipped ${s.issueId}: ${s.reason}`);
  lines.push(...manualNotesBlock(result));
  const [heading = "Summary", ...summary] = formatFixSummary(result);
  lines.push(...section(heading), ...summary);
  lines.push(...omittedNote(result));
  lines.push(...aiLines(result.ai));
  const keptChecks = result.outcomes.filter((o) => o.status === "applied" || o.status === "verified").map((o) => o.checks);
  const notChecked = notCheckedSummary(keptChecks);
  if (notChecked.length > 0) lines.push("", ...notChecked.map((line) => `  ${line}`));
  lines.push(...testGateLines(result));
  if (patchPath !== undefined) lines.push("", `Patch written to ${patchPath} (apply with: git apply ${patchPath})`);
  return `${lines.join("\n")}\n`;
}
