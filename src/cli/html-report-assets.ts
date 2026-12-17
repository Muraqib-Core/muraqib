/**
 * Static assets of the HTML report: design tokens, stylesheet and the small inline script.
 *
 * Nothing here contains project data. The report is one self-contained file: system fonts only, no external
 * stylesheet, font, image or script, and nothing needs the network.
 */

import { FIRST_ROWS } from "./html-report-model.js";

/** Design tokens (light theme). They become CSS custom properties on `:root`. */
export const TOKENS = {
  background: "#F8F9FA",
  surfaceLowest: "#FFFFFF",
  surfaceLow: "#F1F3F5",
  surface: "#E9ECEF",
  surfaceHigh: "#DEE2E6",
  text: "#111827",
  textVariant: "#4B5563",
  outline: "#6B7280",
  outlineVariant: "#D1D5DB",
  primary: "#0F172A",
  onPrimary: "#FFFFFF",
  critical: "#7F1D1D",
  criticalContainer: "#FEE2E2",
  onCriticalContainer: "#7F1D1D",
  error: "#B91C1C",
  errorContainer: "#FEF2F2",
  onErrorContainer: "#991B1B",
  warning: "#92400E",
  warningContainer: "#FFFBEB",
  onWarningContainer: "#78350F",
  info: "#1E40AF",
  infoContainer: "#EFF6FF",
  onInfoContainer: "#1E3A8A",
  pass: "#166534",
  passContainer: "#F0FDF4",
  onPassContainer: "#14532D",
} as const;

/** Every text/background pair the stylesheet uses; the unit tests require each to reach 4.5:1. */
export const CONTRAST_PAIRS: ReadonlyArray<readonly [name: string, foreground: string, background: string]> = [
  ["text on background", TOKENS.text, TOKENS.background],
  ["text on surface-lowest", TOKENS.text, TOKENS.surfaceLowest],
  ["text on surface-low", TOKENS.text, TOKENS.surfaceLow],
  ["text on surface", TOKENS.text, TOKENS.surface],
  ["text on surface-high", TOKENS.text, TOKENS.surfaceHigh],
  ["text-variant on background", TOKENS.textVariant, TOKENS.background],
  ["text-variant on surface-lowest", TOKENS.textVariant, TOKENS.surfaceLowest],
  ["text-variant on surface-low", TOKENS.textVariant, TOKENS.surfaceLow],
  ["text-variant on surface", TOKENS.textVariant, TOKENS.surface],
  ["text-variant on surface-high", TOKENS.textVariant, TOKENS.surfaceHigh],
  ["outline on surface-lowest", TOKENS.outline, TOKENS.surfaceLowest],
  ["on-primary on primary", TOKENS.onPrimary, TOKENS.primary],
  ["white on critical", "#FFFFFF", TOKENS.critical],
  ["white on error", "#FFFFFF", TOKENS.error],
  ["white on warning", "#FFFFFF", TOKENS.warning],
  ["white on info", "#FFFFFF", TOKENS.info],
  ["white on pass", "#FFFFFF", TOKENS.pass],
  ["critical on its container", TOKENS.onCriticalContainer, TOKENS.criticalContainer],
  ["error on its container", TOKENS.onErrorContainer, TOKENS.errorContainer],
  ["warning on its container", TOKENS.onWarningContainer, TOKENS.warningContainer],
  ["info on its container", TOKENS.onInfoContainer, TOKENS.infoContainer],
  ["pass on its container", TOKENS.onPassContainer, TOKENS.passContainer],
  ["info solid on surface-lowest (links)", TOKENS.info, TOKENS.surfaceLowest],
];

const kebab = (name: string): string => name.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);

const ROOT_VARS = Object.entries(TOKENS).map(([name, value]) => `--${kebab(name)}:${value}`).join(";");

/** The stylesheet, inlined in a `<style>` element. */
export const HTML_REPORT_CSS = `
:root{${ROOT_VARS};
--r-badge:2px;--r:4px;--r-md:6px;--r-lg:8px;
--s1:4px;--s2:8px;--s3:12px;--s4:16px;--s6:24px;
--font-sans:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
--font-mono:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;
--t-display:700 40px/44px var(--font-sans);
--t-headline-lg:600 20px/28px var(--font-sans);
--t-headline-md:600 16px/24px var(--font-sans);
--t-title-sm:600 14px/20px var(--font-sans);
--t-body-md:400 14px/21px var(--font-sans);
--t-body-sm:400 13px/19px var(--font-sans);
--t-label-lg:500 13px/18px var(--font-sans);
--t-label-sm:600 12px/16px var(--font-sans);
--t-mono-md:500 13px/19px var(--font-mono);
--t-mono-sm:500 12px/17px var(--font-mono);
--ease:100ms ease-out}
*,*::before,*::after{box-sizing:border-box}
html{color-scheme:light}
body{margin:0;font:var(--t-body-md);background:var(--background);color:var(--text);font-variant-numeric:tabular-nums}
[hidden]{display:none!important}
a{color:var(--info)}
h1,h2,h3,p,ul,dl,dd{margin:0}
ul{padding:0;list-style:none}
.page{max-width:1120px;margin:0 auto;padding:var(--s6)}
.stack>*+*{margin-top:var(--s6)}
:focus-visible{outline:3px solid var(--info);outline-offset:2px;border-radius:var(--r)}
.mono{font:var(--t-mono-sm)}
.label{font:var(--t-label-sm);text-transform:uppercase;letter-spacing:.3px;color:var(--text-variant)}
.num{font-variant-numeric:tabular-nums}
.chip,.badge{display:inline-flex;align-items:center;gap:var(--s1);white-space:nowrap}
.badge{font:var(--t-label-sm);text-transform:uppercase;letter-spacing:.3px;padding:2px var(--s2);border-radius:var(--r-badge);color:#fff}
.badge-critical{background:var(--critical)}.badge-error{background:var(--error)}.badge-warning{background:var(--warning)}.badge-info{background:var(--info)}
.code{font:var(--t-mono-sm);background:var(--surface-low);color:var(--text);border:1px solid var(--outline-variant);padding:1px var(--s2);border-radius:var(--r);overflow-wrap:anywhere;white-space:normal}
.status{font:var(--t-label-sm);text-transform:uppercase;letter-spacing:.3px;padding:2px var(--s2);border-radius:var(--r-badge);border:1px solid currentColor}
.st-blocking,.tone-error{background:var(--error-container);color:var(--on-error-container)}
.st-critical,.tone-critical{background:var(--critical-container);color:var(--on-critical-container)}
.st-warning,.tone-warning{background:var(--warning-container);color:var(--on-warning-container)}
.st-info,.tone-info{background:var(--info-container);color:var(--on-info-container)}
.st-pass,.tone-pass{background:var(--pass-container);color:var(--on-pass-container)}
.tone-muted{background:var(--surface-high);color:var(--text)}
.header{background:var(--surface-lowest);border-bottom:1px solid var(--outline-variant)}
.header .page{padding-top:var(--s4);padding-bottom:var(--s4)}
.title-row{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s3)}
.title-row h1{font:var(--t-headline-lg)}
.version{font:var(--t-mono-sm);background:var(--surface-high);color:var(--text);padding:2px var(--s2);border-radius:var(--r)}
.exit-pill{margin-left:auto;display:inline-flex;align-items:center;gap:var(--s2);padding:var(--s1) var(--s3);border-radius:var(--r-lg);border:1px solid currentColor;font:var(--t-label-lg)}
.exit-pill strong{font:var(--t-title-sm)}
.meta-row{display:flex;flex-wrap:wrap;gap:var(--s1) var(--s6);margin-top:var(--s3);font:var(--t-body-sm);color:var(--text-variant)}
.meta-row b{font:var(--t-label-sm);text-transform:uppercase;letter-spacing:.3px;margin-right:var(--s1)}
.meta-row .mono{color:var(--text);overflow-wrap:anywhere}
.legend{margin-top:var(--s2);font:var(--t-label-lg);color:var(--text-variant)}
.grid{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:var(--s6)}
.col-7{grid-column:span 7}.col-5{grid-column:span 5}
.panel{background:var(--surface-lowest);border:1px solid var(--outline-variant);border-radius:var(--r-lg);padding:var(--s4)}
.score-top{display:flex;align-items:center;gap:var(--s4);flex-wrap:wrap}
.score-value{font:var(--t-display);letter-spacing:-.5px}
.score-value small{font:var(--t-headline-md);color:var(--text-variant);letter-spacing:0}
.grade-sq{display:inline-flex;align-items:center;justify-content:center;width:56px;height:56px;border-radius:var(--r-md);font:var(--t-display);font-size:32px;color:#fff}
.grade-A,.grade-B{background:var(--pass)}.grade-C{background:var(--warning)}.grade-D{background:var(--error)}.grade-F{background:var(--critical)}
.grade-chip{font:var(--t-label-sm);padding:1px var(--s2);border-radius:var(--r-badge);border:1px solid currentColor}
.gc-A,.gc-B{background:var(--pass-container);color:var(--on-pass-container)}.gc-C{background:var(--warning-container);color:var(--on-warning-container)}.gc-D{background:var(--error-container);color:var(--on-error-container)}.gc-F{background:var(--critical-container);color:var(--on-critical-container)}
.subscores{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--s3);margin-top:var(--s4);padding-top:var(--s4);border-top:1px solid var(--outline-variant)}
.sub h3{font:var(--t-label-sm);text-transform:uppercase;letter-spacing:.3px;color:var(--text-variant)}
.sub .v{font:var(--t-headline-lg);margin:var(--s1) 0}
.sub .v small{font:var(--t-body-sm);color:var(--text-variant)}
.sub .c{font:var(--t-body-sm);color:var(--text-variant)}
.fine.tight{margin:0 0 var(--s2)}
.card ul.rows.pad{padding:0 var(--s4)}
.fine{margin-top:var(--s3);font:var(--t-body-sm);color:var(--text-variant)}
.cap{margin-top:var(--s3);padding:var(--s2) var(--s3);border-radius:var(--r);font:var(--t-body-sm);background:var(--warning-container);color:var(--on-warning-container);border:1px solid var(--warning)}
.counters{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s3);height:100%}
.counter{background:var(--surface-lowest);border:1px solid var(--outline-variant);border-radius:var(--r-lg);padding:var(--s3) var(--s4);border-left-width:4px}
.counter .n{font:var(--t-headline-lg)}
.counter .l{font:var(--t-label-sm);text-transform:uppercase;letter-spacing:.3px;color:var(--text-variant)}
.counter.total{grid-column:span 2;border-left-color:var(--primary)}
.counter.sev-critical{border-left-color:var(--critical)}.counter.sev-error{border-left-color:var(--error)}.counter.sev-warning{border-left-color:var(--warning)}.counter.sev-info{border-left-color:var(--info)}
.card{background:var(--surface-lowest);border:1px solid var(--outline-variant);border-radius:var(--r-lg);overflow:hidden}
.card-head{display:flex;align-items:center;gap:var(--s2);padding:var(--s3) var(--s4);font:var(--t-headline-md)}
.card-head.red{background:var(--error);color:#fff}
.card-note{padding:var(--s3) var(--s4);font:var(--t-body-sm);color:var(--text-variant);border-bottom:1px solid var(--outline-variant)}
.pass-banner{display:flex;gap:var(--s3);align-items:flex-start;padding:var(--s4);border-radius:var(--r-lg);background:var(--pass-container);color:var(--on-pass-container);border:1px solid var(--pass)}
.pass-banner .tag{font:var(--t-label-sm);letter-spacing:.3px;background:var(--pass);color:#fff;padding:2px var(--s2);border-radius:var(--r-badge)}
.pass-banner h2{font:var(--t-headline-md)}
.pass-banner p{font:var(--t-body-sm);margin-top:var(--s1)}
.alert{padding:var(--s3) var(--s4);border-radius:var(--r-lg);font:var(--t-body-sm);border:1px solid currentColor}
.notice-bar{display:flex;flex-wrap:wrap;gap:var(--s2) var(--s3);align-items:flex-start;padding:var(--s3) var(--s4);border-radius:var(--r-lg);background:var(--warning-container);color:var(--on-warning-container);border:1px solid var(--warning)}
.notice-bar .tag{font:var(--t-label-sm);letter-spacing:.3px;background:var(--warning);color:#fff;padding:2px var(--s2);border-radius:var(--r-badge)}
.notice-bar ul{flex:1;font:var(--t-body-sm)}
h2.section{font:var(--t-headline-md);margin-bottom:var(--s3)}
table{width:100%;border-collapse:collapse;font:var(--t-body-sm)}
th,td{text-align:left;vertical-align:top;padding:var(--s2) var(--s3);border-bottom:1px solid var(--outline-variant);overflow-wrap:anywhere}
th{font:var(--t-label-sm);text-transform:uppercase;letter-spacing:.3px;color:var(--text-variant);background:var(--surface-low)}
td ul{display:grid;gap:var(--s1)}
.toolbar{display:none;flex-wrap:wrap;gap:var(--s2);align-items:center;position:sticky;top:0;z-index:2;background:var(--background);padding:var(--s2) 0}
.js .toolbar{display:flex}
.toolbar input[type=search]{flex:1 1 220px;min-width:180px;padding:6px var(--s3);border:1px solid var(--outline);border-radius:var(--r);font:var(--t-body-sm);background:var(--surface-lowest);color:var(--text)}
.toolbar input::placeholder{color:var(--text-variant)}
button{font:var(--t-label-lg);cursor:pointer;border:1px solid var(--outline);background:var(--surface-lowest);color:var(--text);border-radius:var(--r);padding:5px var(--s3);transition:background var(--ease),color var(--ease),border-color var(--ease)}
button:hover{background:var(--surface-low)}
button.chip{border-radius:var(--r-lg)}
button.chip[aria-pressed=true]{background:var(--primary);color:var(--on-primary);border-color:var(--primary)}
button.chip[aria-pressed=false]{text-decoration:line-through}
.count{margin-left:auto;font:var(--t-label-lg);color:var(--text-variant)}
.modules>*+*{margin-top:var(--s3)}
details.module{background:var(--surface-lowest);border:1px solid var(--outline-variant);border-radius:var(--r-lg)}
details.module.is-blocking{border-left:4px solid var(--error)}
details.module>summary{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s2) var(--s3);padding:var(--s3) var(--s4);cursor:pointer;list-style:none;transition:background var(--ease)}
details.module>summary:hover{background:var(--surface-low)}
summary::-webkit-details-marker{display:none}
.chev{display:inline-block;width:10px;height:10px;border-right:2px solid var(--text-variant);border-bottom:2px solid var(--text-variant);transform:rotate(-45deg);transition:transform var(--ease)}
details[open]>summary>.chev{transform:rotate(45deg)}
.mname{font:var(--t-title-sm)}
.counts{margin-left:auto;display:flex;flex-wrap:wrap;gap:var(--s2);font:var(--t-label-sm)}
.counts .status{text-transform:none;letter-spacing:0}
.module-body{padding:0 var(--s4) var(--s3);border-top:1px solid var(--outline-variant)}
.module-msg{margin-top:var(--s3);font:var(--t-body-sm);color:var(--text-variant)}
.empty{margin-top:var(--s3);font:var(--t-body-sm);color:var(--text-variant)}
ul.rows>li{padding:var(--s3) 0;border-bottom:1px solid var(--outline-variant)}
ul.rows>li:last-child{border-bottom:0}
.row-head{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s2) var(--s3)}
.row-title{font:var(--t-title-sm);overflow-wrap:anywhere}
.loc{margin-left:auto;font:var(--t-mono-sm);color:var(--text-variant);overflow-wrap:anywhere;text-align:right}
.msg{margin-top:var(--s2);font:var(--t-body-sm);color:var(--text-variant);white-space:pre-wrap;overflow-wrap:anywhere}
.rec{margin-top:var(--s2);font:var(--t-body-sm);overflow-wrap:anywhere}
.rec b{font:var(--t-label-sm);text-transform:uppercase;letter-spacing:.3px;color:var(--pass)}
.occ{font:var(--t-label-lg);color:var(--text-variant)}
details.examples{margin-top:var(--s2);background:var(--surface-low);border:1px solid var(--outline-variant);border-radius:var(--r-md)}
details.examples>summary{padding:var(--s2) var(--s3);cursor:pointer;font:var(--t-label-lg);display:flex;align-items:center;gap:var(--s2)}
details.examples ul{padding:0 var(--s3) var(--s2)}
details.examples li.issue{padding:var(--s2) 0;border-top:1px solid var(--outline-variant)}
.more-bar{display:none;align-items:center;gap:var(--s2);padding-top:var(--s3);border-top:1px solid var(--outline-variant)}
.js .more-bar{display:flex}
.more-note{font:var(--t-body-sm);color:var(--text-variant);margin-right:auto}
.js .beyond{display:none}
.footer{margin-top:var(--s6);padding-top:var(--s4);border-top:1px solid var(--outline-variant);font:var(--t-body-sm);color:var(--text-variant)}
.footer pre{margin:var(--s2) 0;background:var(--primary);color:var(--on-primary);padding:var(--s3);border-radius:var(--r-md);font:var(--t-mono-md);white-space:pre-wrap;overflow-wrap:anywhere}
.footer p+p{margin-top:var(--s2)}
@media (max-width:820px){.col-7,.col-5{grid-column:span 12}.subscores{grid-template-columns:1fr}.exit-pill{margin-left:0}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
@media print{
body{background:#fff;font-size:11pt}
.toolbar,.js .toolbar,.more-bar,.js .more-bar{display:none!important}
.js .beyond,.beyond{display:list-item!important}
li.row[hidden],li.issue[hidden],details.module[hidden],.modules [hidden]{display:block!important}
li.row[hidden],li.issue[hidden]{display:list-item!important}
details::details-content{content-visibility:visible;display:block;block-size:auto}
.chev{display:none}
.page{max-width:none;padding:0}
.card,.panel,.counter,.pass-banner,ul.rows>li,details.module{break-inside:avoid}
a{color:inherit}
*{-webkit-print-color-adjust:exact;print-color-adjust:exact}
}
`;

/**
 * Whether a row matches the severity chips and the search text. Pure: the inline script calls it for every row,
 * including rows that are hidden behind "Show next 50", so search and filters never miss a finding.
 *
 * @param severity - Row severity
 * @param haystack - Lower-case search index of the row
 * @param active - Which severity chips are on
 * @param query - Lower-case search text, or ""
 */
export function rowMatches(severity: string, haystack: string, active: Readonly<Record<string, boolean>>, query: string): boolean {
  if (active[severity] !== true) return false;
  return query === "" || haystack.indexOf(query) !== -1;
}

/**
 * How many rows of a module to show. While a filter or a search is active every matching row is shown; otherwise only
 * the first `limit`.
 *
 * @param matching - Rows that pass the filters
 * @param limit - Rows the reader has asked to see so far
 * @param filtering - True while a chip is off or the search box is not empty
 */
export function pageLimit(matching: number, limit: number, filtering: boolean): number {
  return filtering ? matching : Math.min(limit, matching);
}

/**
 * Labels of the two "more" buttons.
 *
 * @param matching - Rows that pass the filters
 * @param shown - Rows currently shown
 * @param step - Rows added by "Show next"
 */
export function moreLabels(matching: number, shown: number, step: number): { next: string; all: string; note: string } {
  return {
    next: `Show next ${Math.min(step, Math.max(0, matching - shown))}`,
    all: `Show all ${matching}`,
    note: `Showing ${shown} of ${matching} rows`,
  };
}

/** Rows added by one click on "Show next". */
export const PAGE_STEP = 50;

/**
 * The inline script: severity chips, search, expand/collapse all, "Showing X of Y", and "Show next / Show all" for long
 * modules. It is progressive enhancement only (the page is complete and its sections open and close without it), it
 * embeds no project data, and it binds events with `addEventListener`. Its pure helpers are the functions above,
 * injected as source so the tests exercise the code that ships.
 */
export const HTML_REPORT_SCRIPT = `
${rowMatches.toString()}
${pageLimit.toString()}
${moreLabels.toString()}
(function () {
  var FIRST = __FIRST__, STEP = ${PAGE_STEP};
  var SEVERITIES = ["critical", "error", "warning", "info"];
  var active = { critical: true, error: true, warning: true, info: true };
  var query = "";
  var all = function (sel, from) { return Array.prototype.slice.call((from || document).querySelectorAll(sel)); };
  document.documentElement.classList.add("js");
  var items = all("#modules .issue");
  var mirrored = all("#blocking .issue");
  var groups = all("#modules li.group");
  var examples = all("#modules details.examples");
  var modules = all("#modules details.module").map(function (el) {
    var list = el.querySelector("ul.rows");
    return { el: el, rows: list ? Array.prototype.slice.call(list.children) : [], limit: FIRST, bar: el.querySelector(".more-bar") };
  });
  var counter = document.getElementById("count");
  var search = document.getElementById("search");

  function matches(el) {
    return rowMatches(el.getAttribute("data-sev"), el.getAttribute("data-search") || "", active, query);
  }
  function anyVisible(container) { return container.querySelector(".issue:not([hidden])") !== null; }
  function filtering() {
    return query !== "" || SEVERITIES.some(function (s) { return !active[s]; });
  }
  function apply() {
    var on = filtering(), shown = 0;
    items.forEach(function (el) { var ok = matches(el); el.hidden = !ok; if (ok) shown += 1; });
    mirrored.forEach(function (el) { el.hidden = !matches(el); });
    groups.forEach(function (g) { g.hidden = !anyVisible(g); });
    examples.forEach(function (d) { if (on && anyVisible(d)) d.open = true; });
    modules.forEach(function (m) {
      var any = anyVisible(m.el);
      m.el.hidden = on && !any;
      if (on && any) m.el.open = true;
      var rows = m.rows.filter(function (r) { return !r.hidden; });
      var n = pageLimit(rows.length, m.limit, on);
      m.rows.forEach(function (r) { r.classList.remove("beyond"); });
      rows.forEach(function (r, i) { if (i >= n) r.classList.add("beyond"); });
      if (m.bar) {
        m.bar.hidden = n >= rows.length;
        var labels = moreLabels(rows.length, n, STEP);
        m.bar.querySelector(".more-note").textContent = labels.note;
        m.bar.querySelector("[data-more=next]").textContent = labels.next;
        m.bar.querySelector("[data-more=all]").textContent = labels.all;
      }
    });
    if (counter) counter.textContent = "Showing " + shown + " of " + items.length;
  }
  function setAll(open) { modules.forEach(function (m) { m.el.open = open; }); examples.forEach(function (d) { d.open = open; }); }
  function openAncestors(el) {
    for (var node = el; node; node = node.parentElement) if (node.tagName === "DETAILS") node.open = true;
  }

  all("button.chip").forEach(function (chip) {
    chip.addEventListener("click", function () {
      var sev = chip.getAttribute("data-sev");
      active[sev] = !active[sev];
      chip.setAttribute("aria-pressed", active[sev] ? "true" : "false");
      apply();
    });
  });
  if (search) search.addEventListener("input", function () { query = search.value.trim().toLowerCase(); apply(); });
  var expand = document.getElementById("expand-all"), collapse = document.getElementById("collapse-all");
  if (expand) expand.addEventListener("click", function () { setAll(true); });
  if (collapse) collapse.addEventListener("click", function () { setAll(false); });
  modules.forEach(function (m) {
    if (!m.bar) return;
    m.bar.querySelector("[data-more=next]").addEventListener("click", function () { m.limit += STEP; apply(); });
    m.bar.querySelector("[data-more=all]").addEventListener("click", function () { m.limit = Infinity; apply(); });
  });

  function jump() {
    if (!location.hash) return;
    var target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (!target) return;
    modules.forEach(function (m) { if (m.el.contains(target)) m.limit = Infinity; });
    apply();
    openAncestors(target);
    target.scrollIntoView();
  }
  window.addEventListener("hashchange", jump);

  var before = null;
  window.addEventListener("beforeprint", function () {
    var every = modules.map(function (m) { return m.el; }).concat(examples);
    before = every.map(function (d) { return d.open; });
    setAll(true);
  });
  window.addEventListener("afterprint", function () {
    if (!before) return;
    modules.map(function (m) { return m.el; }).concat(examples).forEach(function (d, i) { d.open = before[i]; });
    before = null;
  });

  apply();
  jump();
})();
`.replace("__FIRST__", String(FIRST_ROWS));
