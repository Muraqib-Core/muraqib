/**
 * Output Formatters for different formats (JSON, Text, HTML, CSV, Markdown, SARIF)
 */
import { sanitizeForDisplay } from "../utils/safe-output.js";
import { scanCoverageLines } from "./scan-coverage.js";
import { ADVISORY_HEADING, advisoryText } from "./advisory.js";
import { escapeHtml } from "../webview/render/escape.js";
import { findingRows, type FindingRow } from "./finding-rows.js";
import { FAVICON_LINK } from "../shared/logo.js";
import { formatSarif } from "./sarif.js";
import { formatMarkdown } from "./scorecard-markdown.js";
import { formatNotAnalysedLines } from "../orchestrator/not-analysed.js";
import { formatSkippedLine } from "../utils/skipped-files.js";
import { countModuleStates, moduleRunStatus, severityKeyLines } from "./module-status.js";
import { DEFAULT_FIX_FIRST, DEFAULT_MAX_LINES, collectFindings, renderFindings, renderQuiet } from "./text-report.js";
import { FAIL_ON_LEVELS } from "../core/audit-exit-code.js";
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
function summaryLines(report: AuditReport, merged: number): string[] {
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
 * @param options - `all`, `maxLines`, `quiet`, `fixFirst`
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

  const lines: string[] = [
    "╔════════════════════════════════════════════╗",
    "║         Muraqib Audit Report              ║",
    "╚════════════════════════════════════════════╝",
    "",
    `📁 Project Root: ${report.projectRoot}`,
    `⏱️  Generated: ${new Date(report.timestamp).toLocaleString()}`,
    "",
    ...summaryLines(report, merged),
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

/** One collapsible table per severity; critical and error start open. */
function htmlFindings(rows: readonly FindingRow[]): string {
  const sections = FAIL_ON_LEVELS.flatMap((severity) => {
    const group = rows.filter((row) => row.severity === severity);
    if (group.length === 0) return [];
    const open = severity === "critical" || severity === "error" ? " open" : "";
    const body = group
      .map((row) => {
        const where = row.line === "" ? row.file : `${row.file}:${row.line}`;
        const advice = row.recommendation === "" ? "" : `<div class="advice">→ ${escapeHtml(row.recommendation)}</div>`;
        return `<tr><td>${escapeHtml(row.module)}<div class="code">${escapeHtml(row.code)}</div></td><td class="where">${escapeHtml(where)}</td><td>${escapeHtml(row.message)}${advice}</td></tr>`;
      })
      .join("\n");
    return [
      `<details${open}><summary><span class="status-badge ${severity}">${severity}</span>${group.length} finding(s)</summary>
<table><thead><tr><th>Module</th><th>Location</th><th>Finding</th></tr></thead><tbody>
${body}
</tbody></table></details>`,
    ];
  });
  return sections.length === 0 ? "" : `<div class="findings"><h2>Findings</h2>${sections.join("\n")}</div>`;
}

/** `failed`, `issues` or `ok`: the colour of a module's row. */
function htmlModuleClass(data: unknown): string {
  if (typeof data !== "object" || data === null) return "ok";
  if (moduleRunStatus(data).state === "failed") return "error";
  const issues: unknown = (data as { issues?: unknown }).issues;
  return Array.isArray(issues) && issues.length > 0 ? "issues" : "ok";
}

/**
 * Format html.
 *
 * @param report - Report
 * @returns Format html result
 */
export function formatHtml(rawReport: AuditReport): string {
  const report = sanitizeForDisplay(rawReport);
  const criticalColor = "#dc2626";
  const errorColor = "#ea580c";
  const warningColor = "#eab308";
  const infoColor = "#0ea5e9";
  const advice = advisoryText(report.modules);

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Muraqib Audit Report</title>
  ${FAVICON_LINK}
  <style>
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }

    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #f3f4f6;
      padding: 20px;
      color: #1f2937;
    }

    .container {
      max-width: 1200px;
      margin: 0 auto;
      background: white;
      border-radius: 12px;
      box-shadow: 0 10px 25px rgba(0,0,0,0.1);
      overflow: hidden;
    }

    .header {
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      color: white;
      padding: 40px;
      text-align: center;
    }

    .header h1 {
      font-size: 2.5em;
      margin-bottom: 10px;
    }

    .header p {
      opacity: 0.9;
      font-size: 1.1em;
    }

    .content {
      padding: 40px;
    }

    .summary-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 20px;
      margin-bottom: 40px;
    }

    .summary-card {
      padding: 20px;
      border-radius: 8px;
      text-align: center;
      border-left: 4px solid #ddd;
    }

    .summary-card.critical {
      background: #fecaca;
      border-color: ${criticalColor};
    }

    .summary-card.error {
      background: #fed7aa;
      border-color: ${errorColor};
    }

    .summary-card.warning {
      background: #fef08a;
      border-color: ${warningColor};
    }

    .summary-card.info {
      background: #cffafe;
      border-color: ${infoColor};
    }

    .summary-card h3 {
      font-size: 2em;
      margin-bottom: 5px;
      font-weight: bold;
    }

    .summary-card p {
      font-size: 0.9em;
      opacity: 0.8;
    }

    .meta {
      background: #f9fafb;
      padding: 20px;
      border-radius: 8px;
      margin-bottom: 30px;
      font-size: 0.95em;
    }

    .meta-item {
      margin: 8px 0;
    }

    .meta-label {
      font-weight: 600;
      color: #6b7280;
    }

    .modules {
      margin-top: 30px;
    }

    .module-item {
      background: #f9fafb;
      padding: 15px;
      margin-bottom: 10px;
      border-radius: 6px;
      border-left: 4px solid #ddd;
    }

    .module-item.ok {
      border-left-color: #10b981;
    }

    .module-item.issues {
      border-left-color: #f59e0b;
    }

    .module-item.error {
      border-left-color: #ef4444;
    }

    .footer {
      background: #f3f4f6;
      padding: 20px 40px;
      text-align: center;
      font-size: 0.9em;
      color: #6b7280;
      border-top: 1px solid #e5e7eb;
    }

    .status-badge {
      display: inline-block;
      padding: 4px 8px;
      border-radius: 4px;
      font-size: 0.85em;
      font-weight: 600;
      margin-right: 8px;
    }

    .status-badge.critical {
      background: ${criticalColor};
      color: white;
    }

    .status-badge.error {
      background: ${errorColor};
      color: white;
    }

    .status-badge.warning {
      background: ${warningColor};
      color: black;
    }

    .status-badge.info {
      background: ${infoColor};
      color: white;
    }
    .findings { margin-bottom: 30px; }
    .findings summary { cursor: pointer; padding: 10px 0; font-weight: 600; }
    .findings table { width: 100%; border-collapse: collapse; font-size: 0.9em; table-layout: fixed; }
    .findings th, .findings td { border-bottom: 1px solid #e5e7eb; padding: 8px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
    .findings th:first-child { width: 20%; }
    .findings th:nth-child(2) { width: 30%; }
    .findings .code, .findings .advice { color: #6b7280; font-size: 0.9em; }
    .findings .where { font-family: monospace; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>🔍 Muraqib Audit Report</h1>
      <p>Comprehensive Code Quality & Security Analysis</p>
    </div>

    <div class="content">
      <div class="meta">
        <div class="meta-item">
          <span class="meta-label">📁 Project Root:</span>
          ${escapeHtml(report.projectRoot)}
        </div>
        <div class="meta-item">
          <span class="meta-label">⏱️ Generated:</span>
          ${new Date(report.timestamp).toLocaleString()}
        </div>
      </div>

      <div class="summary-grid">
        <div class="summary-card">
          <h3>${report.summary.total}</h3>
          <p>Total Issues</p>
        </div>
        <div class="summary-card critical">
          <h3>${report.summary.critical}</h3>
          <p>Critical</p>
        </div>
        <div class="summary-card error">
          <h3>${report.summary.error}</h3>
          <p>Error</p>
        </div>
        <div class="summary-card warning">
          <h3>${report.summary.warning}</h3>
          <p>Warning</p>
        </div>
        <div class="summary-card info">
          <h3>${report.summary.info}</h3>
          <p>Info</p>
        </div>
      </div>

      ${scanCoverageLines(report).length ? `<section><h2>Scanner Coverage</h2><pre>${escapeHtml(scanCoverageLines(report).join("\n"))}</pre></section>` : ""}
      ${advice === undefined ? "" : `<section><h2>${ADVISORY_HEADING}</h2><pre style="white-space: pre-wrap">${escapeHtml(advice)}</pre></section>`}
      ${htmlFindings(findingRows(report.modules))}
      <div class="modules">
        <h2>Module Results</h2>
        ${Object.entries(report.modules)
          .map(
            ([name, data]) => `
          <div class="module-item ${htmlModuleClass(data)}">
            <strong>${escapeHtml(name)}</strong>
          </div>
        `
          )
          .join("")}
      </div>
    </div>

    <div class="footer">
      <p>Generated by Muraqib Core • ${new Date().getFullYear()}</p>
    </div>
  </div>
</body>
</html>`;

  return html;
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
