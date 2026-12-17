/**
 * Static assets of the HTML report: its stylesheet and its small inline script.
 *
 * Neither contains project data. The report must stay one self-contained file, so there is no external font, image,
 * stylesheet or script, and nothing here needs the network.
 */

/** Colour pairs (foreground on background) used by the report; the unit tests check each is at least 4.5:1. */
export const HTML_REPORT_PALETTE = {
  page: { fg: "#111827", bg: "#f4f5f7" },
  card: { fg: "#111827", bg: "#ffffff" },
  muted: { fg: "#4b5563", bg: "#ffffff" },
  mutedOnPage: { fg: "#4b5563", bg: "#f4f5f7" },
  link: { fg: "#1d4ed8", bg: "#ffffff" },
  critical: { fg: "#ffffff", bg: "#b91c1c" },
  error: { fg: "#ffffff", bg: "#c2410c" },
  warning: { fg: "#451a03", bg: "#fde68a" },
  info: { fg: "#0c4a6e", bg: "#e0f2fe" },
  gradeA: { fg: "#ffffff", bg: "#166534" },
  gradeB: { fg: "#ffffff", bg: "#15803d" },
  gradeC: { fg: "#ffffff", bg: "#854d0e" },
  gradeD: { fg: "#ffffff", bg: "#b45309" },
  gradeF: { fg: "#ffffff", bg: "#b91c1c" },
  header: { fg: "#ffffff", bg: "#1e293b" },
  headerMuted: { fg: "#cbd5e1", bg: "#1e293b" },
  chipOn: { fg: "#ffffff", bg: "#1e293b" },
  codeText: { fg: "#1f2937", bg: "#eef0f3" },
} as const;

const P = HTML_REPORT_PALETTE;

/** The stylesheet, inlined in a `<style>` element. */
export const HTML_REPORT_CSS = `
*,*::before,*::after{box-sizing:border-box}
html{color-scheme:light}
body{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;background:${P.page.bg};color:${P.page.fg}}
[hidden]{display:none!important}
a{color:${P.link.fg}}
code,.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;font-size:.92em}
code{background:${P.codeText.bg};color:${P.codeText.fg};padding:1px 5px;border-radius:4px;overflow-wrap:anywhere}
h1,h2,h3{line-height:1.25;margin:0}
h2{font-size:1.25rem;margin:0 0 12px}
main{max-width:1100px;margin:0 auto;padding:0 16px 40px}
section{margin-top:28px}
:focus-visible{outline:3px solid #1d4ed8;outline-offset:2px;border-radius:3px}
.report-header{background:${P.header.bg};color:${P.header.fg};padding:28px 16px}
.report-header .inner{max-width:1100px;margin:0 auto}
.report-header h1{font-size:1.75rem}
.meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:6px 24px;margin:16px 0 0;padding:0}
.meta div{min-width:0}
.meta dt{color:${P.headerMuted.fg};font-size:.8rem;text-transform:uppercase;letter-spacing:.04em}
.meta dd{margin:0;overflow-wrap:anywhere}
.meta code{background:#334155;color:#ffffff}
.exit-note{color:${P.headerMuted.fg}}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
.card{background:${P.card.bg};border:1px solid #d1d5db;border-radius:10px;padding:14px 16px}
.card .num{font-size:2rem;font-weight:700;line-height:1.1}
.card .lbl{color:${P.muted.fg};font-size:.85rem}
.card.sev-critical{border-left:6px solid ${P.critical.bg}}
.card.sev-error{border-left:6px solid ${P.error.bg}}
.card.sev-warning{border-left:6px solid #b45309}
.card.sev-info{border-left:6px solid #0369a1}
.score{display:flex;flex-wrap:wrap;gap:16px;align-items:stretch}
.score-main{display:flex;align-items:center;gap:16px;background:${P.card.bg};border:1px solid #d1d5db;border-radius:10px;padding:16px 20px;min-width:260px}
.grade{display:inline-flex;align-items:center;justify-content:center;width:64px;height:64px;border-radius:50%;font-size:2rem;font-weight:700;color:#fff}
.grade-A{background:${P.gradeA.bg}}.grade-B{background:${P.gradeB.bg}}.grade-C{background:${P.gradeC.bg}}.grade-D{background:${P.gradeD.bg}}.grade-F{background:${P.gradeF.bg}}
.score-num{font-size:2.4rem;font-weight:700;line-height:1}
.score-num small{font-size:1rem;font-weight:400;color:${P.muted.fg}}
.domains{flex:1;display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}
.domain h3{font-size:1rem;margin-bottom:4px}
.domain .counts{color:${P.muted.fg};font-size:.85rem}
.note{background:#fff7ed;border:1px solid #fdba74;color:#7c2d12;border-radius:8px;padding:10px 14px;margin:12px 0 0}
.notice{background:#eff6ff;border:1px solid #93c5fd;color:#1e3a8a;border-radius:8px;padding:10px 14px;margin:0 0 8px}
.badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:.75rem;font-weight:700;letter-spacing:.03em;text-transform:uppercase;white-space:nowrap}
.badge-critical{background:${P.critical.bg};color:${P.critical.fg}}
.badge-error{background:${P.error.bg};color:${P.error.fg}}
.badge-warning{background:${P.warning.bg};color:${P.warning.fg};border:1px solid #b45309}
.badge-info{background:${P.info.bg};color:${P.info.fg};border:1px solid #0369a1}
.badge-neutral{background:#e5e7eb;color:#111827}
.badge-ok{background:#dcfce7;color:#14532d;border:1px solid #166534}
.toolbar{display:none;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 14px;position:sticky;top:0;background:${P.page.bg};padding:8px 0;z-index:2}
.js .toolbar{display:flex}
.toolbar input[type=search]{flex:1 1 220px;min-width:180px;padding:7px 10px;border:1px solid #6b7280;border-radius:6px;font:inherit;background:#fff;color:${P.page.fg}}
button{font:inherit;cursor:pointer;border:1px solid #475569;background:#fff;color:${P.page.fg};border-radius:6px;padding:6px 12px}
button.chip[aria-pressed=true]{background:${P.chipOn.bg};color:${P.chipOn.fg}}
button.chip[aria-pressed=false]{text-decoration:line-through}
.count{margin-left:auto;color:${P.muted.fg}}
details.module{background:${P.card.bg};border:1px solid #d1d5db;border-radius:10px;margin-bottom:10px}
details.module>summary{padding:12px 16px;cursor:pointer;display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;list-style:none}
details.module>summary::-webkit-details-marker{display:none}
details.module>summary::before{content:"\\25B8";color:${P.muted.fg};width:1em}
details.module[open]>summary::before{content:"\\25BE"}
.mname{font-weight:700}
.pills{display:flex;flex-wrap:wrap;gap:6px;margin-left:auto}
.module-body{padding:0 16px 14px;border-top:1px solid #e5e7eb}
.module-msg{color:${P.muted.fg};margin:10px 0}
ul.issues{list-style:none;margin:0;padding:0}
.issue{border:1px solid #e5e7eb;border-left-width:5px;border-radius:8px;padding:10px 12px;margin-top:10px;background:#fff}
.issue.sev-critical{border-left-color:${P.critical.bg}}
.issue.sev-error{border-left-color:${P.error.bg}}
.issue.sev-warning{border-left-color:#b45309}
.issue.sev-info{border-left-color:#0369a1}
.issue-head{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:baseline}
.issue-title{font-weight:600;overflow-wrap:anywhere}
.loc{margin-top:4px}
.msg{margin:6px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}
.rec{margin:6px 0 0;overflow-wrap:anywhere}
.rec strong{color:#14532d}
details.group{margin-top:10px;border:1px dashed #9ca3af;border-radius:8px;padding:0 12px}
details.group>summary{cursor:pointer;padding:9px 0;display:flex;flex-wrap:wrap;gap:8px;align-items:center}
details.group[open]>summary{border-bottom:1px solid #e5e7eb}
details.group ul.issues{padding-bottom:10px}
table{border-collapse:collapse;width:100%;background:#fff;border:1px solid #d1d5db}
th,td{text-align:left;vertical-align:top;padding:8px 10px;border-bottom:1px solid #e5e7eb;overflow-wrap:anywhere}
th{background:#f3f4f6}
td ul{margin:0;padding-left:18px}
.blocking .issue a.jump{margin-left:auto}
.empty{color:${P.muted.fg};margin:10px 0 0}
footer{max-width:1100px;margin:32px auto 0;padding:16px;color:${P.mutedOnPage.fg};border-top:1px solid #d1d5db}
footer pre{background:#111827;color:#f9fafb;padding:10px 12px;border-radius:6px;overflow-x:auto;white-space:pre-wrap;overflow-wrap:anywhere}
@media print{
body{background:#fff;font-size:11pt}
.toolbar,.js .toolbar{display:none}
.report-header{background:#fff;color:#000;border-bottom:2px solid #000}
.report-header .meta dt,.exit-note{color:#333}
.meta code{background:#eee;color:#000}
details::details-content{content-visibility:visible;display:block;block-size:auto}
details.module>summary::before{content:"\\25BE"}
.card,.issue,details.module,details.group{break-inside:avoid}
a{color:inherit}
*{-webkit-print-color-adjust:exact;print-color-adjust:exact}
}
`;

/**
 * The inline script: severity chips, text search, expand/collapse all and the "showing X of Y" counter.
 * It is progressive enhancement only (the report is fully readable and the sections still open and close without it),
 * it embeds no project data, and it binds events with `addEventListener` rather than inline handler attributes.
 */
export const HTML_REPORT_SCRIPT = `
(function () {
  var root = document.documentElement;
  root.classList.add("js");
  var SEVERITIES = ["critical", "error", "warning", "info"];
  var active = { critical: true, error: true, warning: true, info: true };
  var query = "";
  var items = Array.prototype.slice.call(document.querySelectorAll("#modules .issue"));
  var mirrored = Array.prototype.slice.call(document.querySelectorAll("#blocking .issue"));
  var groups = Array.prototype.slice.call(document.querySelectorAll("#modules details.group"));
  var modules = Array.prototype.slice.call(document.querySelectorAll("#modules details.module"));
  var counter = document.getElementById("count");
  var search = document.getElementById("search");
  var chips = Array.prototype.slice.call(document.querySelectorAll("button.chip"));

  function matches(el) {
    if (!active[el.getAttribute("data-sev")]) return false;
    return query === "" || (el.getAttribute("data-search") || "").indexOf(query) !== -1;
  }
  function visibleIn(container) {
    return container.querySelector(".issue:not([hidden])") !== null;
  }
  function filtering() {
    return query !== "" || SEVERITIES.some(function (s) { return !active[s]; });
  }
  function apply() {
    var shown = 0;
    items.forEach(function (el) {
      var ok = matches(el);
      el.hidden = !ok;
      if (ok) shown += 1;
    });
    mirrored.forEach(function (el) { el.hidden = !matches(el); });
    var on = filtering();
    groups.forEach(function (g) {
      var any = visibleIn(g);
      g.hidden = on && !any;
      if (on && any) g.open = true;
    });
    modules.forEach(function (m) {
      var any = visibleIn(m);
      m.hidden = on && !any;
      if (on && any) m.open = true;
    });
    if (counter) counter.textContent = "showing " + shown + " of " + items.length;
  }
  function setAll(open) {
    modules.concat(groups).forEach(function (d) { d.open = open; });
  }
  function openAncestors(el) {
    for (var node = el; node; node = node.parentElement) {
      if (node.tagName === "DETAILS") node.open = true;
    }
  }

  chips.forEach(function (chip) {
    chip.addEventListener("click", function () {
      var sev = chip.getAttribute("data-sev");
      active[sev] = !active[sev];
      chip.setAttribute("aria-pressed", active[sev] ? "true" : "false");
      apply();
    });
  });
  if (search) {
    search.addEventListener("input", function () {
      query = search.value.trim().toLowerCase();
      apply();
    });
  }
  var expand = document.getElementById("expand-all");
  var collapse = document.getElementById("collapse-all");
  if (expand) expand.addEventListener("click", function () { setAll(true); });
  if (collapse) collapse.addEventListener("click", function () { setAll(false); });

  function jump() {
    if (!location.hash) return;
    var target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (target) { openAncestors(target); target.scrollIntoView(); }
  }
  window.addEventListener("hashchange", jump);

  var before = null;
  window.addEventListener("beforeprint", function () {
    var all = modules.concat(groups);
    before = all.map(function (d) { return d.open; });
    setAll(true);
  });
  window.addEventListener("afterprint", function () {
    if (!before) return;
    modules.concat(groups).forEach(function (d, i) { d.open = before[i]; });
    before = null;
  });

  apply();
  jump();
})();
`;
