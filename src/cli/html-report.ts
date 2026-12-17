/**
 * The HTML report: one self-contained file (inline CSS and script, system fonts, no network) that lists every finding
 * with its file, line, message and recommendation.
 *
 * Sections are native `<details>`, so they open and close without JavaScript; the inline script only adds filtering,
 * search, "expand all" and "Show next / Show all". Every string that comes from the project (paths, messages, package
 * names, scanner diagnostics) goes through {@link escapeHtml}, also when it is placed in an attribute or in the search
 * index. The score, grade and domain breakdown come from `core/scorecard.ts` and are never recomputed here.
 */
import { CRITICAL_SCORE_CAP, SEVERITY_PENALTY } from "../core/scorecard.js";
import type { DomainBreakdown, ScoreDomain } from "../core/scorecard.js";
import { formatNotAnalysedLines } from "../orchestrator/not-analysed.js";
import { formatSkippedLine } from "../utils/skipped-files.js";
import { escapeHtml } from "../webview/render/escape.js";
import { HTML_REPORT_CSS, HTML_REPORT_SCRIPT } from "./html-report-assets.js";
import { FIRST_ROWS, HTML_SEVERITIES, buildModel, passFacts } from "./html-report-model.js";
import type { HtmlIssue, HtmlModel, HtmlModule, HtmlRow, HtmlSeverity } from "./html-report-model.js";
import { readPackageVersion } from "./package-version.js";
import { scanMetadataOf } from "./scan-coverage.js";
import { scorecardFromReport } from "./scorecard-markdown.js";
import type { AuditReport } from "./types.js";

export { GROUP_MIN, HTML_SEVERITIES } from "./html-report-model.js";

const DOMAIN_LABEL: Record<ScoreDomain, string> = { security: "Security", dependencies: "Dependencies", "code-quality": "Code Quality" };
const SEVERITY_LABEL: Record<HtmlSeverity, string> = { critical: "Critical", error: "Error", warning: "Warning", info: "Info" };
const EXIT_TONE: Record<0 | 1 | 3, string> = { 0: "tone-pass", 1: "tone-error", 3: "tone-warning" };
const EXIT_MEANING: Record<0 | 1 | 3, string> = { 0: "Pass", 1: "Blocking findings", 3: "Scanner failed" };

/** UTC time as `YYYY-MM-DD HH:MM:SS UTC` plus the ISO value for the `datetime` attribute. */
function utc(timestamp: number): { iso: string; label: string } {
  if (!Number.isFinite(timestamp)) return { iso: "unknown", label: "unknown" };
  const iso = new Date(timestamp).toISOString();
  return { iso, label: `${iso.slice(0, 19).replace("T", " ")} UTC` };
}

function location(issue: HtmlIssue): string | undefined {
  if (issue.file === undefined) return undefined;
  return issue.line === undefined ? issue.file : `${issue.file}:${issue.line}`;
}

/** Lower-cased text the search box matches against: code, severity, module, title, file, message and recommendation. */
function searchText(issue: HtmlIssue): string {
  return [issue.code, issue.severity, issue.module, issue.title, location(issue) ?? "", issue.message, issue.recommendation ?? ""].join(" ").toLowerCase();
}

const badge = (severity: HtmlSeverity): string => `<span class="badge badge-${severity}">${SEVERITY_LABEL[severity]}</span>`;
const codeChip = (code: string): string => `<span class="code">${escapeHtml(code)}</span>`;
const recommendation = (text: string | undefined): string =>
  text === undefined ? "" : `<p class="rec"><b>Recommendation:</b> ${escapeHtml(text)}</p>`;

/** An issue's own attributes: id, severity and the lower-cased, escaped search index. */
function issueAttrs(issue: HtmlIssue, withId: boolean): string {
  return `${withId ? ` id="i-${issue.id}"` : ""} data-sev="${issue.severity}" data-search="${escapeHtml(searchText(issue))}"`;
}

/** The blocking-card copy of an issue: no message (the module section has it), a link to the full entry. */
function renderBlockingRow(issue: HtmlIssue): string {
  const where = location(issue);
  return `<li class="issue" data-sev="${issue.severity}" data-search="${escapeHtml(searchText(issue))}">`
    + `<div class="row-head">${badge(issue.severity)}${codeChip(issue.code)}<span class="row-title">${escapeHtml(issue.title)}</span>`
    + `<span class="mono">${escapeHtml(issue.module)}</span>`
    + `<span class="loc">${where === undefined ? "" : `${escapeHtml(where)} · `}<a href="#i-${issue.id}">details</a></span></div>`
    + `${recommendation(issue.recommendation)}</li>`;
}

function renderIssueRow(issue: HtmlIssue): string {
  const where = location(issue);
  return `<li class="row issue"${issueAttrs(issue, true)}><div class="row-head">${badge(issue.severity)}${codeChip(issue.code)}`
    + `<span class="row-title">${escapeHtml(issue.title)}</span>${where === undefined ? "" : `<span class="loc">${escapeHtml(where)}</span>`}</div>`
    + `${issue.message === "" ? "" : `<p class="msg">${escapeHtml(issue.message)}</p>`}${recommendation(issue.recommendation)}</li>`;
}

/** The value all members share, or `undefined` when they differ. */
function shared(values: readonly (string | undefined)[]): string | undefined {
  const [first] = values;
  return first !== undefined && values.every((value) => value === first) ? first : undefined;
}

/**
 * One row for several issues of one code and severity: "N× occurrences" and a "Show N example locations" list with
 * every member's real location. A message, title or recommendation common to all members is shown once, on the row;
 * one that differs is shown on each member, so nothing is lost.
 */
function renderGroupRow(row: Extract<HtmlRow, { kind: "group" }>): string {
  const { members, severity, code } = row;
  const title = shared(members.map((member) => member.title));
  const message = shared(members.map((member) => member.message));
  const rec = shared(members.map((member) => member.recommendation));
  const items = members.map((member) => {
    const where = location(member);
    const lead = where ?? (title === undefined ? "" : member.title);
    const parts = [
      lead === "" ? "" : `<span class="mono">${escapeHtml(lead)}</span>`,
      where !== undefined && title === undefined ? `<span class="row-title">${escapeHtml(member.title)}</span>` : "",
      message === undefined && member.message !== "" ? `<p class="msg">${escapeHtml(member.message)}</p>` : "",
      rec === undefined ? recommendation(member.recommendation) : "",
    ];
    return `<li class="issue"${issueAttrs(member, true)}>${parts.join("")}</li>`;
  });
  return `<li class="row group" data-sev="${severity}"><div class="row-head">${badge(severity)}${codeChip(code)}`
    + `<span class="row-title">${escapeHtml(title ?? "Repeated finding (details differ)")}</span>`
    + `<span class="occ">${members.length}&times; occurrences</span></div>`
    + `${message === undefined || message === "" ? "" : `<p class="msg">${escapeHtml(message)}</p>`}${recommendation(rec)}`
    + `<details class="examples"><summary>Show ${members.length} example locations</summary><ul>${items.join("")}</ul></details></li>`;
}

function renderMoreBar(total: number): string {
  return `<div class="more-bar" role="group" aria-label="Show more rows"><span class="more-note">Showing ${FIRST_ROWS} of ${total} rows</span>`
    + `<button type="button" data-more="next">Show next ${Math.min(50, total - FIRST_ROWS)}</button>`
    + `<button type="button" data-more="all">Show all ${total}</button></div>`;
}

function moduleChip(module: HtmlModule): string {
  if (module.blocking) return `<span class="status st-blocking">Blocking</span>`;
  if (module.worst === undefined) return `<span class="status st-pass">Pass</span>`;
  return `<span class="status st-${module.worst}">${SEVERITY_LABEL[module.worst]}</span>`;
}

function renderModule(module: HtmlModule): string {
  const counts = HTML_SEVERITIES.filter((severity) => module.counts[severity] > 0)
    .map((severity) => `<span class="status st-${severity}">${module.counts[severity]} ${SEVERITY_LABEL[severity]}</span>`).join("");
  const rows = module.rows.map((row) => (row.kind === "group" ? renderGroupRow(row) : renderIssueRow(row.issue))).join("");
  const body = module.issues.length === 0
    ? `<p class="empty">No issues found.</p>`
    : `<ul class="rows">${rows}</ul>${module.rows.length > FIRST_ROWS ? renderMoreBar(module.rows.length) : ""}`;
  const message = module.message === undefined ? "" : `<p class="module-msg">${escapeHtml(module.message)}</p>`;
  return `<details class="module${module.blocking ? " is-blocking" : ""}"${module.blocking ? " open" : ""}>`
    + `<summary><span class="chev" aria-hidden="true"></span><span class="mname">${escapeHtml(module.name)}</span>${moduleChip(module)}`
    + `<span class="counts">${counts}</span></summary><div class="module-body">${message}${body}</div></details>`;
}

function renderHeader(report: AuditReport, model: HtmlModel): string {
  const version = readPackageVersion();
  const time = utc(report.timestamp);
  const { exitCode } = model;
  return `<header class="header"><div class="page">`
    + `<div class="title-row"><h1>Muraqib Audit Report</h1><span class="version">${version === "unknown" ? "version unknown" : `v${escapeHtml(version)}`}</span>`
    + `<span class="exit-pill ${EXIT_TONE[exitCode]}">Exit code <strong>${exitCode}</strong> · ${EXIT_MEANING[exitCode]}</span></div>`
    + `<div class="meta-row"><span><b>Path:</b><span class="mono">${escapeHtml(report.projectRoot)}</span></span>`
    + `<span><b>Scanned:</b><time class="mono" datetime="${escapeHtml(time.iso)}">${escapeHtml(time.label)}</time></span></div>`
    + `<p class="legend">Exit codes: 0 pass · 1 blocking · 3 scanner failed</p></div></header>`;
}

function renderDomain(row: DomainBreakdown): string {
  return `<div class="sub"><h3>${DOMAIN_LABEL[row.domain]}</h3><div class="v">${row.score}<small>/100</small> <span class="grade-chip gc-${row.grade}">Grade ${row.grade}</span></div>`
    + `<div class="c">critical ${row.counts.critical} · high ${row.counts.high} · medium ${row.counts.medium} · low ${row.counts.low}</div></div>`;
}

function renderScore(report: AuditReport): string {
  const { scorecard } = scorecardFromReport(report);
  const cap = scorecard.capped
    ? `<p class="cap">Score capped at ${CRITICAL_SCORE_CAP}: at least one critical finding exists (it would be ${scorecard.uncappedScore} otherwise).</p>`
    : "";
  const method = `Starting from 100, each finding subtracts ${SEVERITY_PENALTY.critical} (critical), ${SEVERITY_PENALTY.high} (high), `
    + `${SEVERITY_PENALTY.medium} (medium) or ${SEVERITY_PENALTY.low} (low). ${scorecard.info} informational finding(s) are not scored.`;
  return `<div class="panel col-7"><div class="score-top"><div><div class="label">Overall Score</div>`
    + `<div class="score-value">${scorecard.score}<small>/100</small></div></div>`
    + `<span class="grade-sq grade-${scorecard.grade}" role="img" aria-label="Grade ${scorecard.grade}">${scorecard.grade}</span></div>${cap}`
    + `<div class="subscores">${scorecard.byDomain.map(renderDomain).join("")}</div><p class="fine">${escapeHtml(method)}</p></div>`;
}

function renderCounters(report: AuditReport): string {
  const { summary } = report;
  const tile = (cls: string, count: number, label: string): string => `<div class="counter ${cls}"><div class="n">${count}</div><div class="l">${label}</div></div>`;
  return `<div class="col-5"><div class="counters">${tile("total", summary.total, "Total issues")}`
    + `${HTML_SEVERITIES.map((severity) => tile(`sev-${severity}`, summary[severity], SEVERITY_LABEL[severity])).join("")}</div></div>`;
}

/** The PASS banner; each claim is made only when the report proves it. */
function renderPass(report: AuditReport, model: HtmlModel): string {
  const facts = passFacts(report, model);
  const { summary } = report;
  const claims = [
    `No critical or error finding in ${facts.modules} module${facts.modules === 1 ? "" : "s"} that ran.`,
    ...(summary.warning + summary.info > 0 ? [`${summary.warning} warning(s) and ${summary.info} info finding(s) do not block.`] : []),
    ...(facts.allFilesAnalysed ? ["All files analysed."] : ["Some files were not analysed; see the notices below."]),
    ...(facts.scannersSucceeded === true ? ["All scanners succeeded."] : []),
    ...(facts.scannersSucceeded === false ? ["Scanner coverage is incomplete; see Scanner coverage below."] : []),
  ];
  return `<section aria-labelledby="h-block"><div class="pass-banner"><span class="tag">PASS</span><div><h2 id="h-block">No blocking findings</h2><p>${escapeHtml(claims.join(" "))}</p></div></div></section>`;
}

function renderBlocking(report: AuditReport, model: HtmlModel): string {
  if (model.blocking.length > 0) {
    return `<section class="card" id="blocking" aria-labelledby="h-block"><h2 class="card-head red" id="h-block">Blocking findings (${model.blocking.length})</h2>`
      + `<p class="card-note">Critical and error findings make the exit code 1. Fix these first.</p>`
      + `<ul class="rows pad">${model.blocking.map(renderBlockingRow).join("")}</ul></section>`;
  }
  if (model.exitCode === 0) return renderPass(report, model);
  const why = model.exitCode === 3
    ? "A scanner failed (exit code 3), so the result is incomplete. See Scanner coverage below."
    : "No critical or error finding is listed, so exit code 1 comes from policy (--fail-on-warning or the scan mode).";
  return `<section aria-labelledby="h-block"><div class="alert ${EXIT_TONE[model.exitCode]}"><h2 id="h-block" class="section">No blocking findings listed</h2><p>${why}</p></div></section>`;
}

function renderNotices(report: AuditReport): string {
  const skipped = formatSkippedLine(report.skipped);
  const lines = [
    ...(report.ignored !== undefined && report.ignored.issues > 0 ? [`${report.ignored.issues} issue(s) hidden by .muraqibignore`] : []),
    ...(skipped === undefined ? [] : [skipped]),
    ...formatNotAnalysedLines(report.notAnalysed),
  ];
  if (lines.length === 0) return "";
  return `<section class="notice-bar" role="note"><span class="tag">NOTICE</span><ul>${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul></section>`;
}

function renderCoverage(report: AuditReport): string {
  const scan = scanMetadataOf(report);
  if (scan === undefined) return "";
  const rows = scan.scannerCoverage.map((coverage) => {
    const notes = [
      ...coverage.diagnostics,
      ...(coverage.scannedInputs.length > 0 ? [`Scanned: ${coverage.scannedInputs.join(", ")}`] : []),
      ...(coverage.skippedInputs.length > 0 ? [`Skipped: ${coverage.skippedInputs.join(", ")}`] : []),
    ];
    const tone = coverage.status === "success" ? "tone-pass" : coverage.status === "partial" ? "tone-warning" : coverage.status === "failed" ? "tone-error" : "tone-muted";
    return `<tr><th scope="row">${escapeHtml(coverage.scanner)}</th><td><span class="status ${tone}">${escapeHtml(coverage.status)}</span></td>`
      + `<td>${notes.length === 0 ? "&mdash;" : `<ul>${notes.map((note) => `<li>${escapeHtml(note)}</li>`).join("")}</ul>`}</td></tr>`;
  });
  return `<section aria-labelledby="h-cov"><h2 class="section" id="h-cov">Scanner coverage</h2>`
    + `<p class="fine tight">Scan policy: <span class="mono">${escapeHtml(String(scan.mode))}</span>; scan exit code: <span class="mono">${escapeHtml(String(scan.exitCode))}</span></p>`
    + `<div class="card"><table><thead><tr><th scope="col">Scanner</th><th scope="col">Coverage Status</th><th scope="col">Notes</th></tr></thead><tbody>${rows.join("")}</tbody></table></div></section>`;
}

function renderToolbar(model: HtmlModel, summary: AuditReport["summary"]): string {
  const chips = HTML_SEVERITIES.map((severity) => `<button type="button" class="chip" data-sev="${severity}" aria-pressed="true">${SEVERITY_LABEL[severity]} (${summary[severity]})</button>`).join("");
  return `<div class="toolbar" role="search" aria-label="Filter findings">${chips}`
    + `<input type="search" id="search" placeholder="Search rule code, file, message" aria-label="Search findings by rule code, file or message" autocomplete="off">`
    + `<button type="button" id="expand-all">Expand all</button><button type="button" id="collapse-all">Collapse all</button>`
    + `<span class="count" id="count" role="status" aria-live="polite">Showing ${model.total} of ${model.total}</span></div>`;
}

function renderFooter(report: AuditReport): string {
  const command = `npx -p @muraqib/core muraqib audit -p ${report.projectRoot} -f html -o muraqib-report.html`;
  return `<footer class="footer"><p>To reproduce this report, run:</p><pre>${escapeHtml(command)}</pre>`
    + `<p>The report does not record which modules or scan flags were used; repeat the ones you used (<span class="mono">--modules</span>, <span class="mono">--skip-modules</span>, <span class="mono">--osv</span>, <span class="mono">--docker</span>, <span class="mono">--env</span>) to get the same scope.</p>`
    + `<p>Muraqib is an estimate: its analysis is regex-based, not data-flow. A value that reaches <span class="mono">eval</span> or SQL through another function is not seen, and a clean report is not proof that the project is safe.</p></footer>`;
}

/**
 * Render the full HTML report.
 *
 * @param report - Report built by the CLI
 * @returns A complete, self-contained HTML document
 */
export function renderHtmlReport(report: AuditReport): string {
  const model = buildModel(report);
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
${renderHeader(report, model)}
<main class="page stack">
<section class="grid" aria-label="Score and counters">${renderScore(report)}${renderCounters(report)}</section>
${renderBlocking(report, model)}
${renderNotices(report)}
${renderCoverage(report)}
<section aria-labelledby="h-mod"><h2 class="section" id="h-mod">Modules</h2>
${renderToolbar(model, report.summary)}
<div class="modules" id="modules">${model.modules.map(renderModule).join("\n")}</div>
</section>
${renderFooter(report)}
</main>
<script>${HTML_REPORT_SCRIPT}</script>
</body>
</html>
`;
}
