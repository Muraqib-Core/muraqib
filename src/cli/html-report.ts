/**
 * @file src/cli/html-report.ts
 * @description The HTML report in Muraqib's identity: the verdict first, then what to fix first, then every finding.
 * One self-contained file: inline CSS and SVG, no script, no network access.
 */
import { formatProjectApps } from "../orchestrator/project-packages.js";
import { sanitizeForDisplay } from "../utils/safe-output.js";
import { escapeHtml } from "../webview/render/escape.js";
import { FAVICON_LINK, LOGO_SVG } from "../shared/logo.js";
import { BRAND } from "../shared/brand.js";
import { FAIL_ON_LEVELS } from "../core/audit-exit-code.js";
import { SUPPRESSED_SECRET_CODE } from "../core/secret-suppression.js";
import { scanCoverageLines } from "./scan-coverage.js";
import { ADVISORY_HEADING, advisoryText } from "./advisory.js";
import { findingRows, type FindingRow } from "./finding-rows.js";
import { moduleRunStatus } from "./module-status.js";
import { DEFAULT_FIX_FIRST, collectFindings, groupByRule, type RuleGroup } from "./text-report.js";
import type { AuditReport } from "./types.js";

const SEVERITY_LABEL: Readonly<Record<(typeof FAIL_ON_LEVELS)[number], string>> = { critical: "Critical", error: "Error", warning: "Warning", info: "Info" };

/** The one sentence a reader needs: did the audit pass, and how much is there to do. */
function verdict(report: AuditReport): { tone: "failed" | "passed"; title: string; detail: string } {
  const { total, critical, error } = report.summary;
  const serious = critical + error;
  const count = `${total} finding(s)`;
  if (report.exitCode === 3) return { tone: "failed", title: "Incomplete", detail: `A scanner could not finish, so this report may miss problems. ${count} so far.` };
  if (report.exitCode === 1) return { tone: "failed", title: "Failed", detail: serious > 0 ? `${count}, ${serious} of them critical or error.` : `${count} block the selected policy.` };
  return { tone: "passed", title: "Passed", detail: total === 0 ? "No findings." : `${count}, none of them block.` };
}

/** One bar split by severity, so the mix is visible before any number is read. */
function severityBar(report: AuditReport): string {
  const parts = FAIL_ON_LEVELS.filter((severity) => report.summary[severity] > 0);
  if (parts.length === 0) return "";
  const label = parts.map((severity) => `${report.summary[severity]} ${severity}`).join(", ");
  const segments = parts.map((severity) => `<span class="seg ${severity}" style="flex-grow:${Number(report.summary[severity])}"></span>`).join("");
  return `<div class="bar" role="img" aria-label="${escapeHtml(label)}">${segments}</div>`;
}

function summaryCards(report: AuditReport): string {
  const cards = FAIL_ON_LEVELS.map(
    (severity) => `<div class="summary-card ${severity}"><h3>${report.summary[severity]}</h3><p>${SEVERITY_LABEL[severity]}</p></div>`
  );
  return `<div class="summary-grid"><div class="summary-card total"><h3>${report.summary.total}</h3><p>Total Issues</p></div>${cards.join("")}</div>`;
}

function fixItem(group: RuleGroup): string {
  const { top } = group;
  const where = top.file === undefined ? "" : `<code>${escapeHtml(top.line === undefined ? top.file : `${top.file}:${top.line}`)}</code>`;
  const more = group.findings.length > 1 ? `<span class="more">and ${group.findings.length - 1} more like it</span>` : "";
  return `<li><div class="fix-title"><span class="status-badge ${escapeHtml(top.severity)}">${escapeHtml(top.severity)}</span><strong>${escapeHtml(top.title)}</strong></div>
<p>${escapeHtml(top.recommendation ?? top.message)}</p><div class="fix-where">${where}${more}</div></li>`;
}

/** The same ranking as the terminal's "Fix first" block: worst severity, best confidence, production code first. */
function fixFirst(report: AuditReport): string {
  const findings = collectFindings(report.modules).findings.filter((finding) => finding.code !== SUPPRESSED_SECRET_CODE);
  const groups = groupByRule(findings)
    .filter((group) => group.top.severity !== "info")
    .slice(0, DEFAULT_FIX_FIRST);
  return groups.length === 0 ? "" : `<section><h2>Fix first</h2><ol class="fix">${groups.map(fixItem).join("")}</ol></section>`;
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
        const advice = row.recommendation === "" ? "" : `<div class="advice">${escapeHtml(row.recommendation)}</div>`;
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
  return sections.length === 0 ? "" : `<section class="findings"><h2>Findings</h2>${sections.join("\n")}</section>`;
}

/** A guard's name and what happened to it, coloured by that state. */
function moduleItem(name: string, data: unknown): string {
  const run = typeof data === "object" && data !== null ? moduleRunStatus(data) : undefined;
  const issues: unknown = typeof data === "object" && data !== null ? (data as { issues?: unknown }).issues : undefined;
  const found = Array.isArray(issues) ? issues.length : 0;
  const [tone, state] =
    run?.state === "failed" ? ["error", "failed"] : run?.state === "skipped" ? ["skipped", "skipped"] : found > 0 ? ["issues", `${found} finding(s)`] : ["ok", "clean"];
  return `<li class="module-item ${tone}"><strong>${escapeHtml(name)}</strong><span>${state}</span></li>`;
}

const STYLES = `
:root { --ink:${BRAND.ink}; --muted:${BRAND.muted}; --bg:${BRAND.background}; --surface:${BRAND.surface}; --line:${BRAND.line};
  --gold:${BRAND.gold}; --critical:${BRAND.critical}; --error:${BRAND.error}; --warning:${BRAND.warning}; --info:${BRAND.info}; --ok:${BRAND.ok}; --on-badge:${BRAND.background}; color-scheme: dark; }
* { margin:0; padding:0; box-sizing:border-box; }
body { background:var(--bg); color:var(--ink); font:16px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
main { max-width:980px; margin:0 auto; padding:32px 20px 48px; }
header { display:flex; gap:16px; align-items:center; }
header svg { width:56px; height:56px; flex:none; border:1px solid var(--line); border-radius:13px; }
h1 { font-size:1.35rem; line-height:1.3; }
header p { color:var(--muted); font-size:.85rem; overflow-wrap:anywhere; }
h2 { font-size:1.15rem; margin:40px 0 14px; color:var(--gold); }
.verdict { margin-top:36px; }
.verdict b { display:block; font-size:clamp(2.6rem, 8vw, 4rem); line-height:1.1; letter-spacing:-.02em; }
.verdict.failed b { color:var(--critical); }
.verdict.passed b { color:var(--ok); }
.verdict p { color:var(--muted); font-size:1.05rem; }
.bar { display:flex; gap:3px; height:10px; margin-top:20px; border-radius:5px; overflow:hidden; }
.seg { min-width:8px; }
.seg.critical { background:var(--critical); } .seg.error { background:var(--error); } .seg.warning { background:var(--warning); } .seg.info { background:var(--info); }
.summary-grid { display:flex; flex-wrap:wrap; gap:8px 36px; margin-top:16px; }
.summary-card h3 { font-size:1.9rem; line-height:1.2; }
.summary-card p { color:var(--muted); font-size:.85rem; }
.summary-card.critical h3 { color:var(--critical); } .summary-card.error h3 { color:var(--error); }
.summary-card.warning h3 { color:var(--warning); } .summary-card.info h3 { color:var(--info); }
.fix { list-style:none; counter-reset:fix; background:var(--surface); border:1px solid var(--line); border-radius:12px; }
.fix li { counter-increment:fix; position:relative; padding:16px 18px 16px 60px; border-bottom:1px solid var(--line); }
.fix li:last-child { border-bottom:0; }
.fix li::before { content:counter(fix); position:absolute; left:18px; top:14px; font-size:1.5rem; font-weight:700; color:var(--gold); }
.fix p { color:var(--muted); margin:4px 0; }
.fix-where { display:flex; flex-wrap:wrap; gap:12px; font-size:.85rem; color:var(--muted); }
code, pre, .where { font-family:ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.fix code { color:var(--ink); overflow-wrap:anywhere; }
pre { background:var(--surface); border:1px solid var(--line); border-radius:8px; padding:14px; white-space:pre-wrap; font-size:.85rem; }
.status-badge { display:inline-block; padding:1px 9px; border-radius:99px; margin-right:10px; font-size:.75rem; font-weight:700; color:var(--on-badge); }
.status-badge.critical { background:var(--critical); }
.status-badge.error { background:var(--error); }
.status-badge.warning { background:var(--warning); }
.status-badge.info { background:var(--info); }
.findings summary { cursor:pointer; padding:10px 0; font-weight:600; }
.findings summary:focus-visible { outline:2px solid var(--gold); outline-offset:2px; }
.findings table { width:100%; border-collapse:collapse; font-size:.87rem; table-layout:fixed; }
.findings th, .findings td { border-bottom:1px solid var(--line); padding:10px 8px; text-align:left; vertical-align:top; overflow-wrap:anywhere; }
.findings th { color:var(--muted); font-weight:600; }
.findings th:first-child { width:22%; }
.findings th:nth-child(2) { width:24%; }
.findings .code, .findings .advice { color:var(--muted); font-size:.92em; }
.modules ul { list-style:none; display:grid; grid-template-columns:repeat(auto-fill, minmax(230px, 1fr)); gap:8px; }
.module-item { display:flex; justify-content:space-between; gap:8px; background:var(--surface); border:1px solid var(--line); border-radius:8px; padding:9px 12px; font-size:.87rem; }
.module-item span { white-space:nowrap; color:var(--muted); }
.module-item.ok span { color:var(--ok); } .module-item.issues span { color:var(--gold); } .module-item.error span { color:var(--critical); }
@media (max-width:600px) { .findings thead { display:none; } .findings table, .findings tbody, .findings tr, .findings td { display:block; width:100%; } .findings td { border:0; padding:2px 0; } .findings tr { border-bottom:1px solid var(--line); padding:12px 0; } }
footer { margin-top:40px; padding-top:16px; border-top:1px solid var(--line); color:var(--muted); font-size:.8rem; }
@media print { :root { --ink:#111; --muted:#555; --bg:#fff; --surface:#fff; --line:#ccc; --gold:#8a5a12; --critical:#b3261e; --error:#a84a0f; --warning:#7a5c00; --info:#1d4ed8; --ok:#1a6b2a; --on-badge:#fff; color-scheme: light; }
  * { -webkit-print-color-adjust:exact; print-color-adjust:exact; } }
`;

/**
 * Format html.
 *
 * @param rawReport - Report
 * @returns A complete HTML document
 */
export function formatHtml(rawReport: AuditReport): string {
  const report = sanitizeForDisplay(rawReport);
  const coverage = scanCoverageLines(report);
  const advice = advisoryText(report.modules);
  const appsLine = formatProjectApps(report.apps);
  const { tone, title, detail } = verdict(report);
  const modules = Object.entries(report.modules).map(([name, data]) => moduleItem(name, data));

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Muraqib Audit Report</title>
${FAVICON_LINK}
<style>${STYLES}</style>
</head>
<body>
<main>
<header>${LOGO_SVG}<div><h1>Muraqib Audit Report</h1><p>${escapeHtml(report.projectRoot)}</p>${appsLine === undefined ? "" : `<p>${escapeHtml(appsLine)}</p>`}<p>${new Date(report.timestamp).toLocaleString()}</p></div></header>
<div class="verdict ${tone}"><b>${title}</b><p>${escapeHtml(detail)}</p></div>
${severityBar(report)}
${summaryCards(report)}
${fixFirst(report)}
${coverage.length ? `<section><h2>Scanner Coverage</h2><pre>${escapeHtml(coverage.join("\n"))}</pre></section>` : ""}
${advice === undefined ? "" : `<section><h2>${ADVISORY_HEADING}</h2><pre>${escapeHtml(advice)}</pre></section>`}
${htmlFindings(findingRows(report.modules))}
<section class="modules"><h2>Module Results</h2><ul>${modules.join("")}</ul></section>
<footer>Generated by Muraqib Core</footer>
</main>
</body>
</html>`;
}
