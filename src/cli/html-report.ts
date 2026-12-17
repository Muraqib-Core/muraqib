/**
 * The HTML report: one self-contained file (inline CSS and script, system fonts, no network) that lists every finding
 * with its file, line, message and recommendation.
 *
 * Sections are native `<details>`, so they open and close without JavaScript; the inline script only adds filtering,
 * search, "expand all" and "Show next / Show all". Every string that comes from the project (paths, messages, package
 * names, scanner diagnostics) goes through {@link escapeHtml}, also when it is placed in an attribute or in the search
 * index. The score, grade and sub-scores come from `core/scorecard.ts` and are never recomputed here.
 */
import { CRITICAL_SCORE_CAP } from "../core/scorecard.js";
import type { DomainBreakdown, ScoreGrade } from "../core/scorecard.js";
import { formatNotAnalysedLines } from "../orchestrator/not-analysed.js";
import { formatSkippedLine } from "../utils/skipped-files.js";
import { escapeHtml } from "../webview/render/escape.js";
import { HTML_REPORT_CSS, HTML_REPORT_SCRIPT, PAGE_STEP } from "./html-report-assets.js";
import { FIRST_ROWS, HTML_SEVERITIES, buildModel, passFacts } from "./html-report-model.js";
import type { HtmlIssue, HtmlModel, HtmlModule, HtmlRow, HtmlSeverity } from "./html-report-model.js";
import { readPackageVersion } from "./package-version.js";
import { scanMetadataOf } from "./scan-coverage.js";
import { scorecardFromReport } from "./scorecard-markdown.js";
import type { AuditReport } from "./types.js";

export { GROUP_MIN, HTML_SEVERITIES } from "./html-report-model.js";

/** Severity names as shown in counters and filter chips. */
const SEVERITY_LABEL: Record<HtmlSeverity, string> = { critical: "Critical", error: "Error", warning: "Warning", info: "Info" };
/** Severity names as shown in badges (the design writes WARN). */
const BADGE_LABEL: Record<HtmlSeverity, string> = { critical: "Critical", error: "Error", warning: "Warn", info: "Info" };
const EXIT_TONE: Record<0 | 1 | 3, string> = { 0: "tone-pass", 1: "tone-error", 3: "tone-warning" };
const EXIT_MEANING: Record<0 | 1 | 3, string> = { 0: "All checks passed", 1: "Blocking findings detected", 3: "Scanner failed" };
const GRADE_TONE: Record<ScoreGrade, string> = { A: "tone-pass", B: "tone-info", C: "tone-warning", D: "tone-warning", F: "tone-error" };

const CHEVRON = `<svg class="chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M4 6l4 4 4-4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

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

const badge = (severity: HtmlSeverity): string => `<span class="badge tone-${severity}">${BADGE_LABEL[severity]}</span>`;
const codeChip = (code: string): string => `<code class="code">${escapeHtml(code)}</code>`;
const advice = (label: string, text: string | undefined): string =>
  text === undefined ? "" : `<p class="rec"><strong>${label}</strong> ${escapeHtml(text)}</p>`;

/** An issue's own attributes: id, severity and the lower-cased, escaped search index. */
function issueAttrs(issue: HtmlIssue): string {
  return ` id="i-${issue.id}" data-sev="${issue.severity}" data-search="${escapeHtml(searchText(issue))}"`;
}

/** A blocking-card row: badge, code, title, location and the recommendation. */
function renderBlockingRow(issue: HtmlIssue): string {
  const where = location(issue);
  return `<li><div class="row-head">${badge(issue.severity)}${codeChip(issue.code)}<span class="row-title">${escapeHtml(issue.title)}</span>`
    + `${where === undefined ? "" : `<code class="loc">${escapeHtml(where)}</code>`}</div>${advice("Recommendation:", issue.recommendation)}</li>`;
}

function renderIssueRow(issue: HtmlIssue): string {
  const where = location(issue);
  return `<li class="row issue"${issueAttrs(issue)}><div class="row-head">${badge(issue.severity)}${codeChip(issue.code)}`
    + `<span class="row-title">${escapeHtml(issue.title)}</span>${where === undefined ? "" : `<code class="loc">${escapeHtml(where)}</code>`}</div>`
    + `${issue.message === "" ? "" : `<p class="msg">${escapeHtml(issue.message)}</p>`}${advice("Fix:", issue.recommendation)}</li>`;
}

/** The value all members share, or `undefined` when they differ. */
function shared(values: readonly (string | undefined)[]): string | undefined {
  const [first] = values;
  return first !== undefined && values.every((value) => value === first) ? first : undefined;
}

/** The "Show next / Show all" footer under a list of `total` rows (hidden until the script runs). */
function renderMoreBar(total: number): string {
  return `<div class="more-bar"><span class="more-note">Showing rows 1&ndash;${FIRST_ROWS} of ${total} (${total - FIRST_ROWS} hidden to preserve page performance)</span>`
    + `<div class="more-btns"><button type="button" data-more="next">Show next ${Math.min(PAGE_STEP, total - FIRST_ROWS)}</button>`
    + `<button type="button" data-more="all">Show all ${total}</button></div></div>`;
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
  const detailOf = (member: HtmlIssue): string => [
    title === undefined ? `<span class="row-title">${escapeHtml(member.title)}</span>` : "",
    message === undefined && member.message !== "" ? `<span class="exmsg">${escapeHtml(member.message)}</span>` : "",
    rec === undefined && member.recommendation !== undefined ? `<span class="exrec"><strong>Fix:</strong> ${escapeHtml(member.recommendation)}</span>` : "",
  ].filter((part) => part !== "").join(" ");
  const hasDetail = members.some((member) => detailOf(member) !== "");
  const items = members.map((member, index) => {
    const detail = detailOf(member);
    return `<tr class="issue"${issueAttrs(member)}><td class="idx">${index + 1}</td><td class="mono">${escapeHtml(location(member) ?? member.title)}</td>`
      + `${hasDetail ? `<td>${detail === "" ? "&mdash;" : detail}</td>` : ""}</tr>`;
  });
  const paged = members.length > FIRST_ROWS;
  return `<li class="row group" data-sev="${severity}"><div class="row-head">${badge(severity)}${codeChip(code)}`
    + `<span class="row-title">${escapeHtml(title ?? "Repeated finding (details differ)")}</span>`
    + `<span class="occ">${members.length}&times; occurrences</span></div>`
    + `${message === undefined || message === "" ? "" : `<p class="msg">${escapeHtml(message)}</p>`}${advice("Fix:", rec)}`
    + `<details class="examples"><summary>Show ${members.length} example locations</summary><div class="ex-table"><div class="table-wrap"><table><thead><tr><th scope="col">#</th><th scope="col">File &amp; Line</th>${hasDetail ? `<th scope="col">Details</th>` : ""}</tr></thead>`
    + `<tbody class="${paged ? "paged" : ""}">${items.join("")}</tbody></table></div></div>${paged ? renderMoreBar(members.length) : ""}</details></li>`;
}

function moduleChip(module: HtmlModule): string {
  if (module.blocking) return `<span class="badge tone-error strong">Blocking</span>`;
  if (module.worst === undefined) return `<span class="badge tone-pass">Pass</span>`;
  return `<span class="badge tone-${module.worst}">${BADGE_LABEL[module.worst]}</span>`;
}

/** Plain counts on the right of a module header: `0 Critical 1 Error 1 Warning 6 Info`. */
function renderCounts(module: HtmlModule): string {
  if (module.issues.length === 0) return `<span class="mcounts"><span class="clean">No issues found</span></span>`;
  return `<span class="mcounts">${HTML_SEVERITIES.map((severity) =>
    `<span class="c-${severity}${module.counts[severity] > 0 && (severity === "critical" || severity === "error") ? " on" : ""}">${module.counts[severity]} ${SEVERITY_LABEL[severity]}</span>`).join("")}</span>`;
}

function renderModule(module: HtmlModule): string {
  const rows = module.rows.map((row) => (row.kind === "group" ? renderGroupRow(row) : renderIssueRow(row.issue))).join("");
  const paged = module.rows.length > FIRST_ROWS;
  const body = module.issues.length === 0
    ? `<p class="empty">No issues found.</p>`
    : `<ul class="rows${paged ? " paged" : ""}">${rows}</ul>${paged ? renderMoreBar(module.rows.length) : ""}`;
  return `<details class="card module"${module.blocking ? " open" : ""}><summary><span class="mhead">${CHEVRON}<span class="mname">${escapeHtml(module.name)}</span>${moduleChip(module)}</span>`
    + `${renderCounts(module)}</summary><div class="module-body">${body}</div></details>`;
}

/** The compact card of a clean module in the zero-findings state. */
function renderZeroCard(module: HtmlModule): string {
  return `<div class="card zero-card"><span class="mhead"><span class="mname">${escapeHtml(module.name)}</span><span class="badge tone-pass">Pass</span></span>${renderCounts(module)}</div>`;
}

function renderHeader(report: AuditReport, model: HtmlModel): string {
  const version = readPackageVersion();
  const time = utc(report.timestamp);
  const { exitCode } = model;
  return `<header class="card header"><div><div class="title-row"><h1>Muraqib Audit Report</h1><span class="version">${version === "unknown" ? "version unknown" : `v${escapeHtml(version)}`}</span></div>`
    + `<div class="meta-row"><span>Path: <strong>${escapeHtml(report.projectRoot)}</strong></span>`
    + `<span>Scanned: <strong><time datetime="${escapeHtml(time.iso)}">${escapeHtml(time.label)}</time></strong></span></div></div>`
    + `<div class="exit-wrap"><div class="exit-pill ${EXIT_TONE[exitCode]} strong"><span class="ec">Exit code ${exitCode}</span><span class="sep" aria-hidden="true">|</span><span class="meaning">${EXIT_MEANING[exitCode]}</span></div>`
    + `<span class="legend">0 pass &middot; 1 blocking &middot; 3 scanner failed</span></div></header>`;
}

function renderSubScore(row: DomainBreakdown): string {
  const label = row.domain === "code-quality" ? "Code Quality" : row.domain === "dependencies" ? "Dependencies" : "Security";
  return `<div class="sub"><span class="nm">${label}</span><div class="val"><span>${row.score}</span><span class="gchip ${GRADE_TONE[row.grade]}" aria-label="Grade ${row.grade}">${row.grade}</span></div></div>`;
}

function renderScore(report: AuditReport): string {
  const { scorecard } = scorecardFromReport(report);
  const cap = scorecard.capped
    ? `<span class="cap-chip" title="At least one critical finding exists; the score would be ${scorecard.uncappedScore} otherwise">capped at ${CRITICAL_SCORE_CAP} (critical finding)</span>`
    : "";
  return `<div class="card score col-7"><div class="score-left"><div><span class="lbl-sm">Overall Score</span>`
    + `<div class="score-num"><span class="v">${scorecard.score}</span><span class="of">/100</span></div>${cap}</div>`
    + `<span class="grade-sq ${GRADE_TONE[scorecard.grade]} strong" role="img" aria-label="Grade ${scorecard.grade}">${scorecard.grade}</span></div>`
    + `<div class="subs">${scorecard.byDomain.map(renderSubScore).join("")}</div></div>`;
}

function renderCounters(report: AuditReport): string {
  const { summary } = report;
  const tile = (cls: string, count: number, label: string): string => `<div class="counter ${cls}"><span class="lbl-sm">${label}</span><span class="n">${count}</span></div>`;
  return `<div class="card counters col-5">${tile(`total${summary.total === 0 ? " zero" : ""}`, summary.total, "Total")}`
    + `${HTML_SEVERITIES.map((severity) => tile(`sev-${severity}${summary[severity] > 0 ? " on" : ""}`, summary[severity], SEVERITY_LABEL[severity])).join("")}</div>`;
}

/** The PASS banner; each claim is made only when the report proves it. */
function renderPass(report: AuditReport, model: HtmlModel): string {
  const facts = passFacts(report, model);
  const { summary } = report;
  const modules = `${facts.modules} module${facts.modules === 1 ? "" : "s"} that ran`;
  const lead = summary.total === 0
    ? `Zero findings in ${modules}.`
    : `No critical or error finding in ${modules}. ${summary.warning} warning(s) and ${summary.info} info finding(s) do not block.`;
  const side = [
    facts.allFilesAnalysed ? "All files analysed" : "Some files were not analysed; see the notice",
    ...(facts.scannersSucceeded === true ? ["All scanners succeeded"] : []),
    ...(facts.scannersSucceeded === false ? ["Scanner coverage is incomplete; see the table"] : []),
  ];
  return `<section class="banner tone-pass" aria-label="Result"><div class="lead"><span class="tag tone-pass">PASS</span><span class="text">${escapeHtml(lead)}</span></div>`
    + `<span class="side">${escapeHtml(side.join(" · "))}</span></section>`;
}

function renderBlocking(report: AuditReport, model: HtmlModel): string {
  if (model.blocking.length > 0) {
    const n = model.blocking.length;
    return `<section class="card blocking" id="blocking" aria-labelledby="h-block"><div class="blocking-head"><h2 id="h-block">Blocking findings (Exit Code ${model.exitCode})</h2>`
      + `<span class="count-note">${n} blocking issue${n === 1 ? "" : "s"} must be resolved</span></div>`
      + `<ul class="rows">${model.blocking.map(renderBlockingRow).join("")}</ul></section>`;
  }
  if (model.exitCode === 0) return renderPass(report, model);
  const why = model.exitCode === 3
    ? "A scanner failed (exit code 3), so the result is incomplete. See the scanner table below."
    : "No critical or error finding is listed, so exit code 1 comes from policy (--fail-on-warning or the scan mode).";
  return `<section class="banner ${EXIT_TONE[model.exitCode]}" aria-label="Result"><div class="lead"><span class="tag">NOTICE</span><span class="text">${why}</span></div></section>`;
}

function renderNotices(report: AuditReport): string {
  const skipped = formatSkippedLine(report.skipped);
  const lines = [
    ...(report.ignored !== undefined && report.ignored.issues > 0 ? [`${report.ignored.issues} issue(s) hidden by .muraqibignore`] : []),
    ...(skipped === undefined ? [] : [skipped]),
    ...formatNotAnalysedLines(report.notAnalysed),
  ];
  if (lines.length === 0) return "";
  return `<section class="banner notice tone-warning" role="note"><div class="lead"><span class="tag tone-warning">NOTICE</span>`
    + `<ul>${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul></div></section>`;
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
    return `<tr><td class="scanner">${escapeHtml(coverage.scanner)}</td><td><span class="badge ${tone}">${escapeHtml(coverage.status)}</span></td>`
      + `<td>${notes.length === 0 ? "&mdash;" : `<ul>${notes.map((note) => `<li>${escapeHtml(note)}</li>`).join("")}</ul>`}</td></tr>`;
  });
  return `<section class="card" aria-label="Scanner coverage"><div class="table-wrap"><table><thead><tr><th scope="col">Scanner</th><th scope="col">Coverage Status</th><th scope="col">Notes</th></tr></thead>`
    + `<tbody>${rows.join("")}</tbody></table></div>`
    + `<p class="policy">Scan policy: ${escapeHtml(String(scan.mode))} &middot; scan exit code ${escapeHtml(String(scan.exitCode))}</p></section>`;
}

function renderToolbar(model: HtmlModel, summary: AuditReport["summary"]): string {
  const chip = (filter: string, label: string, count: number, pressed: boolean): string =>
    `<button type="button" class="fchip" data-filter="${filter}" aria-pressed="${pressed}">${label} (${count})</button>`;
  return `<section class="card toolbar" aria-label="Filter and expand controls"><div class="chips" role="group" aria-label="Filter by severity">`
    + `${chip("all", "All", model.total, true)}${HTML_SEVERITIES.map((severity) => chip(severity, SEVERITY_LABEL[severity], summary[severity], false)).join("")}</div>`
    + `<div class="right-tools"><input type="search" id="search" placeholder="Filter rule, file, or message..." aria-label="Filter findings by rule code, file path, or message" autocomplete="off">`
    + `<button type="button" id="expand-all">Expand all</button><button type="button" id="collapse-all">Collapse all</button>`
    + `<span class="showing" id="count" role="status" aria-live="polite">Showing ${model.total} of ${model.total}</span></div></section>`;
}

function renderFooter(report: AuditReport): string {
  const command = `npx -p @muraqib/core muraqib audit -p ${report.projectRoot} -f html -o muraqib-report.html`;
  return `<footer class="footer"><div class="cmd"><span class="ps">$ </span>${escapeHtml(command)}</div>`
    + `<p>The report does not record which modules or scan flags were used; repeat the ones you used (--modules, --skip-modules, --osv, --docker, --env) to get the same scope.</p>`
    + `<p>Muraqib is an estimate: its analysis is regex-based, not data-flow. A value that reaches eval or SQL through another function is not seen, and a clean report is not proof that the project is safe.</p></footer>`;
}

/**
 * Render the full HTML report.
 *
 * @param report - Report built by the CLI
 * @returns A complete, self-contained HTML document
 */
export function renderHtmlReport(report: AuditReport): string {
  const model = buildModel(report);
  const aside = [renderNotices(report), renderCoverage(report)].join("");
  const modulesBlock = model.total === 0
    ? `<main class="zero-grid" aria-label="Audit modules">${model.modules.map(renderZeroCard).join("")}</main>`
    : `${renderToolbar(model, report.summary)}<main class="modules" id="modules" aria-label="Audit modules">${model.modules.map(renderModule).join("\n")}</main>`;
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
<div class="page">
${renderHeader(report, model)}
<section class="grid" aria-label="Audit score and severity summary">${renderScore(report)}${renderCounters(report)}</section>
${renderBlocking(report, model)}
${aside === "" ? "" : `<div class="notices">${aside}</div>`}
${modulesBlock}
${renderFooter(report)}
</div>
<script>${HTML_REPORT_SCRIPT}</script>
</body>
</html>
`;
}
