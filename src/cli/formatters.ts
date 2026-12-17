/**
 * Output Formatters for different formats (JSON, Text, HTML, CSV)
 */
import { scanCoverageLines } from "./scan-coverage.js";
import { renderHtmlReport } from "./html-report.js";
import { formatMarkdown } from "./scorecard-markdown.js";
import { formatNotAnalysedLines } from "../orchestrator/not-analysed.js";
import { formatSkippedLine } from "../utils/skipped-files.js";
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

interface TextIssue {
  severity: string;
  title: string;
  message: string;
  recommendation?: string;
  location?: { file?: string; line?: number };
}

const SEVERITY_ICONS: Record<string, string> = {
  critical: "🔴",
  error: "🟠",
  warning: "🟡",
  info: "🔵",
};

function isTextIssue(value: unknown): value is TextIssue {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v["severity"] === "string" && typeof v["title"] === "string" && typeof v["message"] === "string";
}

function formatIssueLines(issues: unknown): string[] {
  if (!Array.isArray(issues)) return [];
  const out: string[] = [];
  for (const issue of issues) {
    if (!isTextIssue(issue)) continue;
    const icon = SEVERITY_ICONS[issue.severity] ?? "•";
    const file = issue.location?.file;
    const line = issue.location?.line;
    const showFile = file !== undefined && (line !== undefined || !issue.title.includes(file));
    const where = showFile ? ` (${file}${line !== undefined ? `:${line}` : ""})` : "";
    out.push(`      ${icon} [${issue.severity}] ${issue.title}${where}`);
    out.push(`         ${issue.message}`);
    if (issue.recommendation) out.push(`         → ${issue.recommendation}`);
  }
  return out;
}

/**
 * Format text.
 *
 * @param report - Report
 * @returns Format text result
 */
export function formatText(report: AuditReport): string {
  const lines: string[] = [];

  lines.push("╔════════════════════════════════════════════╗");
  lines.push("║         Muraqib Audit Report              ║");
  lines.push("╚════════════════════════════════════════════╝");
  lines.push("");

  lines.push(`📁 Project Root: ${report.projectRoot}`);
  lines.push(
    `⏱️  Generated: ${new Date(report.timestamp).toLocaleString()}`
  );
  lines.push("");

  lines.push("📊 Summary");
  lines.push("──────────────────────────────");
  lines.push(`  Total Issues:  ${report.summary.total}`);
  lines.push(`  🔴 Critical:   ${report.summary.critical}`);
  lines.push(`  🟠 Error:      ${report.summary.error}`);
  lines.push(`  🟡 Warning:    ${report.summary.warning}`);
  lines.push(`  🔵 Info:       ${report.summary.info}`);
  if (report.ignored !== undefined && report.ignored.issues > 0) {
    lines.push(`  ${report.ignored.issues} issue(s) hidden by .muraqibignore`);
  }
  const skippedLine = formatSkippedLine(report.skipped);
  if (skippedLine !== undefined) lines.push(`  ${skippedLine}`);
  for (const line of formatNotAnalysedLines(report.notAnalysed)) lines.push(`  ${line}`);
  lines.push("");

  // Module breakdown
  const moduleCount = Object.keys(report.modules).length;
  if (moduleCount > 0) {
    lines.push("🔍 Module Results");
    lines.push("──────────────────────────────");

    for (const [moduleName, moduleData] of Object.entries(report.modules)) {
      if (typeof moduleData === "object" && moduleData !== null) {
        let status = "❓";
        const { status: moduleStatus, issues } = moduleData as { status?: unknown; issues?: unknown };
        if (typeof moduleStatus === "string") {
          status = moduleStatus;
        } else if (Array.isArray(issues)) {
          status = issues.length > 0 ? "⚠️" : "✅";
        }
        lines.push(`  ${status} ${moduleName}`);
        lines.push(...formatIssueLines(issues));
      }
    }
  }

  lines.push("");
  lines.push("═══════════════════════════════════════════════");
  const coverage = scanCoverageLines(report);
  if (coverage.length) lines.push("Scanner Coverage", ...coverage, "");
  lines.push("End of Report");

  return lines.join("\n");
}

/**
 * Format html: a self-contained report with every finding, a score card and, when scripting is on, filters and search.
 *
 * @param report - Report
 * @returns Format html result
 */
export function formatHtml(report: AuditReport): string {
  return renderHtmlReport(report);
}

/**
 * Format csv.
 *
 * @param report - Report
 * @returns Format csv result
 */
export function formatCsv(report: AuditReport): string {
  const lines: string[] = [
    "Module,Severity,Count",
    `Summary,Critical,${report.summary.critical}`,
    `Summary,Error,${report.summary.error}`,
    `Summary,Warning,${report.summary.warning}`,
    `Summary,Info,${report.summary.info}`,
  ];

  for (const line of scanCoverageLines(report)) {
    lines.push(`Scan,Coverage,"${line.replaceAll('"', '""')}"`);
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
  format: OutputFormat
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
    case "text":
    default:
      return formatText(report);
  }
}
