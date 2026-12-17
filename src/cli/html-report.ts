/**
 * The HTML report: one self-contained file (inline CSS and script, no network, no external font or image) that lists
 * every finding with its file, line, message and recommendation.
 *
 * Sections are native `<details>` elements, so they open and close without JavaScript; the inline script only adds
 * filtering, search and "expand all". Every string that comes from the project (paths, messages, package names,
 * scanner diagnostics) goes through {@link escapeHtml}, also when it is placed in an attribute or in the search index.
 * The score, grade and domain breakdown come from `core/scorecard.ts` and are never recomputed here.
 */
import { SEVERITY_PENALTY, CRITICAL_SCORE_CAP } from "../core/scorecard.js";
import type { DomainBreakdown, ScoreDomain, ScoreGrade } from "../core/scorecard.js";
import { formatNotAnalysedLines } from "../orchestrator/not-analysed.js";
import { formatSkippedLine } from "../utils/skipped-files.js";
import { escapeHtml } from "../webview/render/escape.js";
import { HTML_REPORT_CSS, HTML_REPORT_SCRIPT } from "./html-report-assets.js";
import { readPackageVersion } from "./package-version.js";
import { scanMetadataOf } from "./scan-coverage.js";
import { scorecardFromReport } from "./scorecard-markdown.js";
import type { AuditReport } from "./types.js";

/** Guard severities, most severe first (the order of the cards, chips and badges). */
export const HTML_SEVERITIES = ["critical", "error", "warning", "info"] as const;
type HtmlSeverity = (typeof HTML_SEVERITIES)[number];

/** Info issues of one code in one module are grouped once there are at least this many. */
export const GROUP_THRESHOLD = 6;

/** Severities that make the exit code 1; the report lists them first. */
const BLOCKING: ReadonlySet<HtmlSeverity> = new Set<HtmlSeverity>(["critical", "error"]);

const DOMAIN_LABEL: Record<ScoreDomain, string> = {
  security: "Security",
  dependencies: "Dependencies",
  "code-quality": "Code Quality",
};

const SEVERITY_LABEL: Record<HtmlSeverity, string> = { critical: "Critical", error: "Error", warning: "Warning", info: "Info" };

const EXIT_MEANING: Record<0 | 1 | 3, string> = {
  0: "pass: nothing blocks",
  1: "blocking: at least one finding blocks the build",
  3: "scanner failed: the result is not trustworthy",
};

/** One issue, read defensively from a loosely typed module result. */
interface HtmlIssue {
  id: number;
  module: string;
  code: string;
  severity: HtmlSeverity;
  title: string;
  message: string;
  file?: string;
  line?: number;
  recommendation?: string;
}

interface HtmlModule {
  name: string;
  status: string;
  message?: string;
  issues: HtmlIssue[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function toSeverity(value: unknown): HtmlSeverity {
  return HTML_SEVERITIES.find((severity) => severity === value) ?? "info";
}

function readIssue(raw: unknown, module: string, id: number): HtmlIssue | undefined {
  if (!isRecord(raw)) return undefined;
  const location = isRecord(raw["location"]) ? raw["location"] : {};
  const file = str(location["file"]);
  const line = typeof location["line"] === "number" ? location["line"] : undefined;
  const code = str(raw["code"]);
  const title = str(raw["title"]);
  const message = str(raw["message"]);
  if (title === undefined && message === undefined && code === undefined) return undefined;
  const recommendation = str(raw["recommendation"]);
  return {
    id,
    module,
    code: code ?? "UNKNOWN",
    severity: toSeverity(raw["severity"]),
    title: title ?? code ?? "Untitled finding",
    message: message ?? "",
    ...(file !== undefined ? { file } : {}),
    ...(line !== undefined ? { line } : {}),
    ...(recommendation !== undefined && recommendation !== "" ? { recommendation } : {}),
  };
}

/** Reads the audit modules of a report in report order; entries that are not audit results (the AI advisory) are skipped. */
function readModules(report: AuditReport): HtmlModule[] {
  const modules: HtmlModule[] = [];
  let nextId = 1;
  for (const [name, data] of Object.entries(report.modules)) {
    if (!isRecord(data) || !Array.isArray(data["issues"])) continue;
    const issues: HtmlIssue[] = [];
    for (const raw of data["issues"] as unknown[]) {
      const issue = readIssue(raw, name, nextId);
      if (issue === undefined) continue;
      issues.push(issue);
      nextId += 1;
    }
    const message = str(data["message"]);
    modules.push({
      name,
      status: str(data["status"]) ?? (issues.length > 0 ? "issues" : "ok"),
      ...(message !== undefined && message !== "" ? { message } : {}),
      issues,
    });
  }
  return modules;
}

function countBySeverity(issues: readonly HtmlIssue[]): Record<HtmlSeverity, number> {
  const counts: Record<HtmlSeverity, number> = { critical: 0, error: 0, warning: 0, info: 0 };
  for (const issue of issues) counts[issue.severity] += 1;
  return counts;
}

/** The report's own exit code, else the one derived from its summary (as the CLI does). */
function resolveExitCode(report: AuditReport): 0 | 1 | 3 {
  if (report.exitCode !== undefined) return report.exitCode;
  return report.summary.critical > 0 || report.summary.error > 0 ? 1 : 0;
}

function formatTimestamp(timestamp: number): string {
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : "unknown";
}

function location(issue: HtmlIssue): string | undefined {
  if (issue.file === undefined) return undefined;
  return issue.line === undefined ? issue.file : `${issue.file}:${issue.line}`;
}

/** Lower-cased text the search box matches against: code, severity, module, title, file and message. */
function searchText(issue: HtmlIssue): string {
  return [issue.code, issue.severity, issue.module, issue.title, location(issue) ?? "", issue.message, issue.recommendation ?? ""]
    .join(" ")
    .toLowerCase();
}

function badge(severity: HtmlSeverity): string {
  return `<span class="badge badge-${severity}">${severity}</span>`;
}

function renderIssue(issue: HtmlIssue, mirror: boolean): string {
  const where = location(issue);
  const id = mirror ? "" : ` id="i-${issue.id}"`;
  const head = `<div class="issue-head">${badge(issue.severity)}<code>${escapeHtml(issue.code)}</code>`
    + `<span class="issue-title">${escapeHtml(issue.title)}</span>`
    + (mirror ? `<span class="mono">${escapeHtml(issue.module)}</span><a class="jump" href="#i-${issue.id}">details</a>` : "")
    + "</div>";
  const loc = where === undefined ? "" : `<div class="loc"><code>${escapeHtml(where)}</code></div>`;
  const msg = mirror || issue.message === "" ? "" : `<p class="msg">${escapeHtml(issue.message)}</p>`;
  const rec = issue.recommendation === undefined ? "" : `<p class="rec"><strong>Recommendation:</strong> ${escapeHtml(issue.recommendation)}</p>`;
  return `<li class="issue sev-${issue.severity}"${id} data-sev="${issue.severity}" data-search="${escapeHtml(searchText(issue))}">${head}${loc}${msg}${rec}</li>`;
}

/** Info issues whose code appears at least {@link GROUP_THRESHOLD} times in the module, by code. */
function groupedCodes(issues: readonly HtmlIssue[]): Set<string> {
  const counts = new Map<string, number>();
  for (const issue of issues) {
    if (issue.severity === "info") counts.set(issue.code, (counts.get(issue.code) ?? 0) + 1);
  }
  return new Set([...counts].filter(([, count]) => count >= GROUP_THRESHOLD).map(([code]) => code));
}

/** Renders a module's issues; a grouped code appears once, at its first occurrence, with every issue inside it. */
function renderIssueList(issues: readonly HtmlIssue[]): string {
  const grouped = groupedCodes(issues);
  const emitted = new Set<string>();
  const parts: string[] = [];
  for (const issue of issues) {
    if (issue.severity !== "info" || !grouped.has(issue.code)) {
      parts.push(renderIssue(issue, false));
    } else if (!emitted.has(issue.code)) {
      emitted.add(issue.code);
      const members = issues.filter((other) => other.severity === "info" && other.code === issue.code);
      parts.push(
        `<li><details class="group"><summary>${badge("info")}<code>${escapeHtml(issue.code)}</code>`
        + `<span>&times; ${members.length}</span><span class="mono">(expand for all ${members.length})</span></summary>`
        + `<ul class="issues">${members.map((member) => renderIssue(member, false)).join("")}</ul></details></li>`,
      );
    }
  }
  return `<ul class="issues">${parts.join("")}</ul>`;
}

function renderModule(module: HtmlModule): string {
  const counts = countBySeverity(module.issues);
  const open = counts.critical + counts.error > 0 ? " open" : "";
  const pills = module.issues.length === 0
    ? `<span class="badge badge-ok">no issues</span>`
    : HTML_SEVERITIES.filter((severity) => counts[severity] > 0)
      .map((severity) => `<span class="badge badge-${severity}">${counts[severity]} ${severity}</span>`)
      .join("");
  const statusClass = ["ok", "issues", "warning", "error"].includes(module.status) ? module.status : "unknown";
  const body = module.issues.length === 0 ? `<p class="empty">No issues found.</p>` : renderIssueList(module.issues);
  const message = module.message === undefined ? "" : `<p class="module-msg">${escapeHtml(module.message)}</p>`;
  return `<details class="module"${open} data-status="${statusClass}"><summary><span class="mname">${escapeHtml(module.name)}</span>`
    + `<span class="badge badge-neutral">status: ${escapeHtml(module.status)}</span><span class="pills">${pills}</span></summary>`
    + `<div class="module-body">${message}${body}</div></details>`;
}

function renderDomain(row: DomainBreakdown): string {
  return `<div class="card domain"><h3>${DOMAIN_LABEL[row.domain]}</h3>`
    + `<div><span class="score-num">${row.score}<small>/100</small></span> <span class="badge badge-neutral">grade ${row.grade}</span></div>`
    + `<div class="counts">critical ${row.counts.critical} · high ${row.counts.high} · medium ${row.counts.medium} · low ${row.counts.low}</div></div>`;
}

function renderScore(report: AuditReport): string {
  const { scorecard } = scorecardFromReport(report);
  const grade: ScoreGrade = scorecard.grade;
  const cap = scorecard.capped
    ? `<p class="note">Score capped at ${CRITICAL_SCORE_CAP}: at least one critical finding exists (it would be ${scorecard.uncappedScore} otherwise).</p>`
    : "";
  const method = `Starting from 100, each finding subtracts ${SEVERITY_PENALTY.critical} (critical), ${SEVERITY_PENALTY.high} (high), `
    + `${SEVERITY_PENALTY.medium} (medium) or ${SEVERITY_PENALTY.low} (low). Informational findings (${scorecard.info}) are not scored.`;
  return `<section aria-labelledby="h-score"><h2 id="h-score">Score</h2><div class="score">`
    + `<div class="score-main"><span class="grade grade-${grade}" aria-label="Grade ${grade}">${grade}</span>`
    + `<div><div class="score-num">${scorecard.score}<small>/100</small></div><div class="lbl">Overall score, grade ${grade}</div></div></div>`
    + `<div class="domains">${scorecard.byDomain.map(renderDomain).join("")}</div></div>${cap}`
    + `<p class="empty">${escapeHtml(method)}</p></section>`;
}

function renderSeverityCards(report: AuditReport): string {
  const { summary } = report;
  const card = (cls: string, count: number, label: string): string =>
    `<div class="card ${cls}"><div class="num">${count}</div><div class="lbl">${label}</div></div>`;
  return `<section aria-labelledby="h-sev"><h2 id="h-sev">Findings by severity</h2><div class="cards">`
    + card("total", summary.total, "Total issues")
    + HTML_SEVERITIES.map((severity) => card(`sev-${severity}`, summary[severity], SEVERITY_LABEL[severity])).join("")
    + "</div></section>";
}

function renderBlocking(modules: readonly HtmlModule[], exitCode: 0 | 1 | 3): string {
  const blocking = modules.flatMap((module) => module.issues).filter((issue) => BLOCKING.has(issue.severity))
    .sort((a, b) => HTML_SEVERITIES.indexOf(a.severity) - HTML_SEVERITIES.indexOf(b.severity));
  if (blocking.length === 0) {
    const why = exitCode === 1
      ? "No critical or error finding is listed, so the exit code 1 comes from policy (<code>--fail-on-warning</code> or the scan mode)."
      : "Nothing blocks the build.";
    return `<section aria-labelledby="h-block"><h2 id="h-block">Blocking findings</h2><p class="empty">${why}</p></section>`;
  }
  return `<section class="blocking" id="blocking" aria-labelledby="h-block"><h2 id="h-block">Blocking findings (${blocking.length})</h2>`
    + `<p class="empty">Critical and error findings make the exit code 1. Fix these first.</p>`
    + `<ul class="issues">${blocking.map((issue) => renderIssue(issue, true)).join("")}</ul></section>`;
}

function renderCoverage(report: AuditReport): string {
  const scan = scanMetadataOf(report);
  if (scan === undefined) return "";
  const list = (items: readonly string[]): string =>
    items.length === 0 ? "&mdash;" : `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
  const rows = scan.scannerCoverage.map((coverage) =>
    `<tr><th scope="row">${escapeHtml(coverage.scanner)}</th><td><span class="badge badge-neutral">${escapeHtml(coverage.status)}</span></td>`
    + `<td>${list(coverage.scannedInputs)}</td><td>${list(coverage.skippedInputs)}</td><td>${list(coverage.diagnostics)}</td></tr>`,
  );
  return `<section aria-labelledby="h-cov"><h2 id="h-cov">Scanner Coverage</h2>`
    + `<p class="empty">Scan policy: <code>${escapeHtml(String(scan.mode))}</code>; scan exit code: <code>${escapeHtml(String(scan.exitCode))}</code></p>`
    + `<table><thead><tr><th scope="col">Scanner</th><th scope="col">Status</th><th scope="col">Scanned</th><th scope="col">Skipped</th><th scope="col">Diagnostics</th></tr></thead>`
    + `<tbody>${rows.join("")}</tbody></table></section>`;
}

function renderNotices(report: AuditReport): string {
  const lines = [
    ...(report.ignored !== undefined && report.ignored.issues > 0 ? [`${report.ignored.issues} issue(s) hidden by .muraqibignore`] : []),
    ...(formatSkippedLine(report.skipped) === undefined ? [] : [formatSkippedLine(report.skipped) ?? ""]),
    ...formatNotAnalysedLines(report.notAnalysed),
  ];
  if (lines.length === 0) return "";
  return `<section aria-labelledby="h-notes"><h2 id="h-notes">Not analysed</h2>`
    + lines.map((line) => `<p class="notice">${escapeHtml(line)}</p>`).join("") + "</section>";
}

function renderToolbar(total: number, summary: AuditReport["summary"]): string {
  const chips = HTML_SEVERITIES.map(
    (severity) => `<button type="button" class="chip" data-sev="${severity}" aria-pressed="true">${severity} (${summary[severity]})</button>`,
  ).join("");
  return `<div class="toolbar" role="search" aria-label="Filter findings">${chips}`
    + `<input type="search" id="search" placeholder="Search code, file, message" aria-label="Search findings by code, file or message" autocomplete="off">`
    + `<button type="button" id="expand-all">Expand all</button><button type="button" id="collapse-all">Collapse all</button>`
    + `<span class="count" id="count" role="status" aria-live="polite">showing ${total} of ${total}</span></div>`;
}

function renderFooter(report: AuditReport): string {
  const scan = scanMetadataOf(report);
  const scanFlags = scan === undefined ? "" : ` --env ${scan.mode}`;
  const command = `npx -p @muraqib/core muraqib audit --project ${report.projectRoot}${scanFlags} --format html --output muraqib-report.html`;
  const scanNote = scan === undefined ? "" : "<p>Add the same scan flags you used (<code>--osv</code>, <code>--docker</code>) to reproduce the scan layer.</p>";
  return `<footer><p>To reproduce this report, run:</p><pre>${escapeHtml(command)}</pre>${scanNote}`
    + `<p>Muraqib is an estimate: its analysis is regex-based, not data-flow. A value that reaches <code>eval</code> or SQL through another function is not seen, `
    + `and a clean report is not a proof that the project is safe.</p></footer>`;
}

/**
 * Render the full HTML report.
 *
 * @param report - Report built by the CLI
 * @returns A complete, self-contained HTML document
 */
export function renderHtmlReport(report: AuditReport): string {
  const modules = readModules(report);
  const total = modules.reduce((sum, module) => sum + module.issues.length, 0);
  const exitCode = resolveExitCode(report);
  const timestamp = formatTimestamp(report.timestamp);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="light">
<title>Muraqib Audit Report</title>
<style>${HTML_REPORT_CSS}</style>
</head>
<body>
<header class="report-header"><div class="inner"><h1>Muraqib Audit Report</h1>
<dl class="meta">
<div><dt>Tool version</dt><dd>${escapeHtml(readPackageVersion())}</dd></div>
<div><dt>Project root</dt><dd><code>${escapeHtml(report.projectRoot)}</code></dd></div>
<div><dt>Generated</dt><dd><time datetime="${escapeHtml(timestamp)}">${escapeHtml(timestamp)}</time></dd></div>
<div><dt>Exit code</dt><dd><strong>${exitCode}</strong> <span class="exit-note">${EXIT_MEANING[exitCode]} (0 pass / 1 blocking / 3 scanner failed)</span></dd></div>
</dl></div></header>
<main>
${renderScore(report)}
${renderSeverityCards(report)}
${renderBlocking(modules, exitCode)}
${renderNotices(report)}
<section aria-labelledby="h-mod"><h2 id="h-mod">Modules</h2>
${renderToolbar(total, report.summary)}
<div id="modules">${modules.map(renderModule).join("\n")}</div>
</section>
${renderCoverage(report)}
</main>
${renderFooter(report)}
<script>${HTML_REPORT_SCRIPT}</script>
</body>
</html>
`;
}
