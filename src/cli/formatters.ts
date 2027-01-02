/**
 * Output Formatters for different formats (JSON, Text, HTML, CSV, Markdown, SARIF)
 */
import { sanitizeForDisplay } from "../utils/safe-output.js";
import { scanCoverageLines } from "./scan-coverage.js";
import { ADVISORY_HEADING, advisoryText } from "./advisory.js";
import { findingRows } from "./finding-rows.js";
import { formatHtml } from "./html-report.js";
import { TERMINAL_MARK } from "../shared/brand.js";
import { formatSarif } from "./sarif.js";
import { formatMarkdown } from "./scorecard-markdown.js";
import { formatNotAnalysedLines } from "../orchestrator/not-analysed.js";
import { formatProjectApps, formatUncheckedPackages } from "../orchestrator/project-packages.js";
import { formatSkippedLine } from "../utils/skipped-files.js";
import { countModuleStates, moduleRunStatus, severityKeyLines } from "./module-status.js";
import { DEFAULT_FIX_FIRST, DEFAULT_MAX_LINES, collectFindings, renderFindings, renderQuiet } from "./text-report.js";
import type { BaselinedSummary } from "../orchestrator/baseline.js";
import type { AuditReport, OutputFormat } from "./types.js";

/**
 * Format json.
 *
 * @param report - Report
 * @returns Format json result
 */
export function formatJson(report: AuditReport): string {
  return JSON.stringify(report, null, 2);
}

export { formatHtml };

/** Options of the text report. */
export interface TextOptions {
  /** No limits (`--all`): every rule, every location and every finding in full, every module line. */
  all?: boolean | undefined;
  /** Line budget of the report before its footer (`--max-lines`); default {@link DEFAULT_MAX_LINES}. Ignored with `all`. */
  maxLines?: number | undefined;
  /** Only critical and error findings and one summary line (`--quiet`). */
  quiet?: boolean | undefined;
  /** Rules in the "Fix first" block; default {@link DEFAULT_FIX_FIRST}. */
  fixFirst?: number | undefined;
  /** Whether the run had `--workspaces`, which decides what the "not checked" line says. */
  workspaces?: boolean | undefined;
}

/** Fixed-width state word, so module names line up. */
const STATE_WORD = { ran: "ran    ", skipped: "skipped", failed: "failed " } as const;

/** Module status lines: every module with `all`, otherwise only the ones that did not run (the ones a reader must notice). */
function moduleLines(modules: Readonly<Record<string, unknown>>, all: boolean): string[] {
  const lines = Object.entries(modules).flatMap(([name, data]) => {
    if (typeof data !== "object" || data === null) return [];
    const run = moduleRunStatus(data);
    if (!all && run.state === "ran") return [];
    return [`  ${STATE_WORD[run.state]} ${name} (${run.detail})`];
  });
  return lines.length === 0 ? [] : ["🔍 Modules", "──────────────────────────────", ...lines, ""];
}

/** The summary line for `--baseline`: what it hid, what is gone from the baseline, or that it was written. */
function baselineLine(baselined: BaselinedSummary): string {
  if (baselined.updated) return `Baseline updated: ${baselined.issues} finding(s) recorded`;
  if (baselined.pruned !== undefined) return `${baselined.issues} finding(s) hidden by the baseline; ${baselined.pruned} that no longer occur removed from the file`;
  const gone = baselined.resolved > 0 ? `; ${baselined.resolved} baselined finding(s) no longer occur (--baseline <file> --prune drops them)` : "";
  return `${baselined.issues} finding(s) hidden by the baseline${gone}`;
}

/** The summary block: totals, what was hidden or skipped, how many modules ran. */
function summaryLines(report: AuditReport, merged: number, workspaces: boolean): string[] {
  const lines = [
    "📊 Summary",
    "──────────────────────────────",
    `  Total Issues:  ${report.summary.total}`,
    `  🔴 Critical:   ${report.summary.critical}`,
    `  🟠 Error:      ${report.summary.error}`,
    `  🟡 Warning:    ${report.summary.warning}`,
    `  🔵 Info:       ${report.summary.info}`,
  ];
  if (report.baselined !== undefined) lines.push(`  ${baselineLine(report.baselined)}`);
  if (report.ignored !== undefined && report.ignored.issues > 0) {
    lines.push(`  ${report.ignored.issues} issue(s) hidden by .muraqibignore`);
  }
  if (merged > 0) lines.push(`  ${merged} duplicate finding(s) merged in this view (json keeps them all)`);
  const skippedLine = formatSkippedLine(report.skipped);
  if (skippedLine !== undefined) lines.push(`  ${skippedLine}`);
  for (const line of formatNotAnalysedLines(report.notAnalysed)) lines.push(`  ${line}`);
  const uncheckedLine = formatUncheckedPackages(report.uncheckedPackages, workspaces);
  if (uncheckedLine !== undefined) lines.push(`  ${uncheckedLine}`);
  const states = countModuleStates(report.modules);
  if (states.ran + states.skipped + states.failed > 0) {
    lines.push(`  Modules:       ${states.ran} ran, ${states.skipped} skipped, ${states.failed} failed`);
  }
  lines.push("");
  return lines;
}

/** `Muraqib: 14 findings (1 critical, ...)`, the one line `--quiet` ends with. */
function quietSummary(report: AuditReport): string {
  const { total, critical, error, warning, info } = report.summary;
  return `Muraqib: ${total} finding(s): ${critical} critical, ${error} error, ${warning} warning, ${info} info (--quiet lists critical and error only)`;
}

/**
 * Format text.
 *
 * The default report is built to be read top down: totals, modules that did not run, a "Fix first" block, then the
 * other rules, each listed once, all within {@link DEFAULT_MAX_LINES} lines before the footer. Repeats of one cause are
 * merged here only; the other formats keep every finding. The severity key is printed with `all` only.
 *
 * @param report - Report
 * @param options - `all`, `maxLines`, `quiet`, `fixFirst`, `workspaces`
 * @returns Format text result
 */
export function formatText(rawReport: AuditReport, options: TextOptions = {}): string {
  const report = sanitizeForDisplay(rawReport);
  const all = options.all === true;
  const limits = {
    all,
    quiet: options.quiet === true,
    maxLines: options.maxLines ?? DEFAULT_MAX_LINES,
    fixFirst: options.fixFirst ?? DEFAULT_FIX_FIRST,
  };
  const { findings, merged } = collectFindings(report.modules);
  // Asked for explicitly and paid for with a request, so it is printed even with --quiet and outside the line budget.
  const advice = advisoryText(report.modules);
  const adviceLines = advice === undefined ? [] : ["", `🤖 ${ADVISORY_HEADING}`, "──────────────────────────────", advice];
  if (limits.quiet) return [...renderQuiet(findings, quietSummary(report), limits), ...adviceLines].join("\n");

  const appsLine = formatProjectApps(report.apps);
  const lines: string[] = [
    ...TERMINAL_MARK.map((parts, row) => ` ${parts.join("")}${row === 0 ? "   Muraqib Audit Report" : ""}`),
    "",
    `📁 Project Root: ${report.projectRoot}`,
    ...(appsLine === undefined ? [] : [`📦 ${appsLine}`]),
    `⏱️  Generated: ${new Date(report.timestamp).toLocaleString()}`,
    "",
    ...summaryLines(report, merged, options.workspaces === true),
    ...moduleLines(report.modules, all),
  ];
  // The blank line before the footer counts toward the budget.
  lines.push(...renderFindings(findings, { ...limits, maxLines: limits.maxLines - 1 }, lines.length));

  lines.push(...adviceLines);

  lines.push("", "═══════════════════════════════════════════════");
  const coverage = scanCoverageLines(report);
  if (coverage.length) lines.push("Scanner Coverage", ...coverage, "");
  if (all) lines.push(...severityKeyLines(), "");
  else if (findings.length > 0) lines.push("--all shows every message, recommendation and the severity key.", "");
  lines.push("End of Report");

  return lines.join("\n");
}

/** A cell a spreadsheet would run as a formula: `=1+1`, `+cmd`, `-2`, `@SUM(A1)`. */
const FORMULA_START = /^[=+\-@\t\r]/;

/** Quoted CSV cell; text a spreadsheet would evaluate gets a leading `'`. */
function csvCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

/**
 * Format csv.
 *
 * @param report - Report
 * @returns Format csv result
 */
export function formatCsv(rawReport: AuditReport): string {
  const report = sanitizeForDisplay(rawReport);
  const lines: string[] = [
    "Module,Severity,Count",
    `Summary,Critical,${report.summary.critical}`,
    `Summary,Error,${report.summary.error}`,
    `Summary,Warning,${report.summary.warning}`,
    `Summary,Info,${report.summary.info}`,
  ];

  for (const line of scanCoverageLines(report)) {
    lines.push(`Scan,Coverage,${csvCell(line)}`);
  }
  const rows = findingRows(report.modules);
  if (rows.length > 0) {
    lines.push("", "Module,Severity,Code,File,Line,Message,Recommendation");
    for (const row of rows) {
      lines.push([row.module, row.severity, row.code, row.file, row.line, row.message, row.recommendation].map(csvCell).join(","));
    }
  }
  return lines.join("\n");
}

/**
 * Format report.
 *
 * @param report - Report
 * @param format - Format
 * @returns Format report result
 */
export function formatReport(
  report: AuditReport,
  format: OutputFormat,
  options: TextOptions = {}
): string {
  switch (format) {
    case "md":
      return formatMarkdown(report);
    case "json":
      return formatJson(report);
    case "html":
      return formatHtml(report);
    case "csv":
      return formatCsv(report);
    case "sarif":
      return formatSarif(report);
    case "text":
    default:
      return formatText(report, options);
  }
}
