import { FIRST_ROWS } from "./html-report-model.js";

/**
 * Static assets of the HTML report: design tokens, stylesheet and the small inline script.
 *
 * Nothing here contains project data. The report is one self-contained file: system fonts only, no external
 * stylesheet, font, image or script, and nothing needs the network.
 */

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
  ["text-variant on background", TOKENS.textVariant, TOKENS.background],
  ["text-variant on surface-lowest", TOKENS.textVariant, TOKENS.surfaceLowest],
  ["text-variant on surface-low", TOKENS.textVariant, TOKENS.surfaceLow],
  ["text-variant on surface", TOKENS.textVariant, TOKENS.surface],
  ["on-primary on primary", TOKENS.onPrimary, TOKENS.primary],
  ["primary on surface-lowest (links)", TOKENS.primary, TOKENS.surfaceLowest],
  ...(["critical", "error", "warning", "info", "pass"] as const).flatMap((tone) => {
    const container = TOKENS[`${tone}Container`];
    const onContainer = tone === "critical" ? TOKENS.onCriticalContainer : tone === "error" ? TOKENS.onErrorContainer : tone === "warning" ? TOKENS.onWarningContainer : tone === "info" ? TOKENS.onInfoContainer : TOKENS.onPassContainer;
    return [
      [`${tone}: on-container on container`, onContainer, container],
      [`${tone}: on-container on surface-lowest (chips, counters)`, onContainer, TOKENS.surfaceLowest],
      [`${tone}: on-container on surface-low`, onContainer, TOKENS.surfaceLow],
    ] as const;
  }),
];

const kebab = (name: string): string => name.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);

const ROOT_VARS = Object.entries(TOKENS).map(([name, value]) => `--${kebab(name)}:${value}`).join(";");

/** A token colour at the given alpha (two hex digits), for the design's `/30` and `/40` borders. */
const alpha = (hex: string, pct: number): string => `${hex}${Math.round((pct / 100) * 255).toString(16).padStart(2, "0")}`;

const TONES = ["critical", "error", "warning", "info", "pass"] as const;
const TONE_RULES = TONES.map((tone) => {
  const on = tone === "critical" ? TOKENS.onCriticalContainer : tone === "error" ? TOKENS.onErrorContainer : tone === "warning" ? TOKENS.onWarningContainer : tone === "info" ? TOKENS.onInfoContainer : TOKENS.onPassContainer;
  return `.tone-${tone}{background:${TOKENS[`${tone}Container`]};color:${on};border-color:${alpha(TOKENS[tone], 30)}}`
    + `.tone-${tone}.strong{border-color:${alpha(TOKENS[tone], 40)}}`;
}).join("\n");

/** The stylesheet, inlined in a `<style>` element. */
export const HTML_REPORT_CSS = `
:root{${ROOT_VARS};
--r-sm:2px;--r:4px;--r-md:6px;--r-lg:8px;
--g1:4px;--g2:8px;--g3:12px;--g4:16px;--g6:24px;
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
body{margin:0;font:var(--t-body-md);background:var(--background);color:var(--text);-webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums}
[hidden]{display:none!important}
h1,h2,h3,p,ul,dl,dd{margin:0}
ul{padding:0;list-style:none}
code,.mono{font:var(--t-mono-sm)}
:focus-visible{outline:2px solid var(--primary);outline-offset:2px;border-radius:var(--r)}
.page{max-width:1120px;margin:0 auto;padding:var(--g6) var(--g4);display:flex;flex-direction:column;gap:var(--g6)}
@media (min-width:768px){.page{padding-left:var(--g6);padding-right:var(--g6)}}
.card{background:var(--surface-lowest);border:1px solid var(--outline-variant);border-radius:var(--r)}
.lbl-sm{font:var(--t-label-sm);text-transform:uppercase;letter-spacing:.3px;color:var(--text-variant)}
.tone-muted{background:var(--surface-high);color:var(--text);border-color:var(--outline-variant)}
${TONE_RULES}
.badge,.tag{display:inline-flex;align-items:center;padding:2px var(--g2);border-radius:var(--r-sm);border-width:1px;border-style:solid;font:var(--t-label-sm);font-family:var(--font-mono);text-transform:uppercase;white-space:nowrap}
.tag{background:var(--surface-lowest)}
.code{font:var(--t-mono-sm);background:var(--surface-low);color:var(--text);padding:2px var(--g1);border-radius:var(--r-sm);border:1px solid var(--outline-variant);overflow-wrap:anywhere}
.header{padding:var(--g4);display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:var(--g3)}
@media (min-width:768px){.header{padding:var(--g6)}}
.title-row{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--g3)}
.title-row h1{font:var(--t-headline-lg);letter-spacing:-.2px}
.version{font:var(--t-mono-sm);color:var(--text-variant);background:var(--surface-low);border:1px solid var(--outline-variant);padding:2px var(--g2);border-radius:var(--r-sm)}
.meta-row{display:flex;flex-wrap:wrap;gap:var(--g1) var(--g6);margin-top:var(--g1);font:var(--t-mono-sm);color:var(--text-variant)}
.meta-row strong{color:var(--text);font-weight:500;overflow-wrap:anywhere}
.exit-wrap{display:flex;flex-direction:column;align-items:flex-end;gap:var(--g1)}
@media (max-width:767px){.exit-wrap{align-items:flex-start}}
.exit-pill{display:inline-flex;align-items:center;gap:var(--g2);padding:var(--g1) var(--g3);border-radius:var(--r);border-width:1px;border-style:solid}
.exit-pill .ec{font:var(--t-mono-md);font-weight:600;text-transform:uppercase;letter-spacing:.025em}
.exit-pill .sep{opacity:.5}
.exit-pill .meaning{font:var(--t-label-lg)}
.legend{font:var(--t-mono-sm);color:var(--text-variant)}
.grid{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:var(--g4);align-items:stretch}
.col-7{grid-column:span 7}.col-5{grid-column:span 5}
@media (max-width:1023px){.col-7,.col-5{grid-column:span 12}}
.score{padding:var(--g4);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--g4)}
.score-left{display:flex;align-items:center;gap:var(--g4)}
.score-num{display:flex;align-items:baseline;gap:var(--g1)}
.score-num .v{font:var(--t-display);letter-spacing:-.5px}
.score-num .of{font:var(--t-headline-md);color:var(--text-variant)}
.cap-chip{display:inline-block;margin-top:var(--g1);font:var(--t-mono-sm);color:var(--on-warning-container);background:var(--warning-container);border:1px solid ${alpha(TOKENS.warning, 30)};border-radius:var(--r-sm);padding:0 var(--g1)}
.grade-sq{display:inline-flex;align-items:center;justify-content:center;width:48px;height:48px;border-radius:var(--r);border-width:1px;border-style:solid;font:var(--t-headline-lg)}
.subs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--g3);padding-left:var(--g4);border-left:1px solid var(--outline-variant)}
@media (max-width:639px){.subs{border-left:0;padding-left:0;border-top:1px solid var(--outline-variant);padding-top:var(--g3);width:100%}}
.sub{display:flex;flex-direction:column;gap:2px}
.sub .nm{font:var(--t-label-sm);color:var(--text-variant)}
.sub .val{display:flex;align-items:baseline;gap:var(--g1);font:var(--t-headline-md)}
.gchip{font:var(--t-mono-sm);padding:2px 6px;border-radius:var(--r-sm)}
.counters{padding:var(--g4);display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:var(--g2);align-items:center}
@media (max-width:639px){.counters{grid-template-columns:repeat(2,minmax(0,1fr))}}
.counter{display:flex;flex-direction:column;gap:2px}
.counter .n{font:var(--t-headline-lg);color:var(--text-variant)}
.counter.total .n{color:var(--text)}
.counter.total.zero .n{color:var(--on-pass-container)}
.counter.sev-critical.on .n,.counter.sev-critical.on .lbl-sm{color:var(--on-critical-container)}
.counter.sev-error.on .n,.counter.sev-error.on .lbl-sm{color:var(--on-error-container)}
.counter.sev-warning.on .n,.counter.sev-warning.on .lbl-sm{color:var(--on-warning-container)}
.counter.sev-info.on .n,.counter.sev-info.on .lbl-sm{color:var(--on-info-container)}
.blocking{border-color:${alpha(TOKENS.error, 40)};overflow:hidden}
.blocking-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--g2);padding:var(--g3) var(--g4);background:var(--error-container);border-bottom:1px solid ${alpha(TOKENS.error, 30)};color:var(--on-error-container)}
.blocking-head h2{font:var(--t-headline-md)}
.blocking-head .count-note{font:var(--t-mono-sm)}
.banner{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--g2);padding:var(--g3) var(--g4);border-radius:var(--r);border-width:1px;border-style:solid}
.banner .lead{display:flex;align-items:center;gap:var(--g2)}
.banner .lead .text{font:var(--t-body-md);font-weight:500}
.banner .side{font:var(--t-mono-sm)}
.banner.notice .lead{align-items:flex-start}
.banner.notice ul{display:grid;gap:2px;font:var(--t-body-md);font-weight:500}
.notices{display:flex;flex-direction:column;gap:var(--g3)}
.table-wrap{overflow-x:auto}
table{width:100%;border-collapse:collapse;text-align:left}
thead tr{background:var(--surface-low);border-bottom:1px solid var(--outline-variant)}
th{padding:var(--g2) var(--g4);font:var(--t-label-sm);text-transform:uppercase;letter-spacing:.3px;color:var(--text-variant);text-align:left}
tbody tr+tr{border-top:1px solid var(--outline-variant)}
td,tbody th{padding:var(--g2) var(--g4);vertical-align:middle;font:var(--t-body-sm);color:var(--text-variant);overflow-wrap:anywhere;text-transform:none;letter-spacing:0;background:none}
td.scanner,tbody th{font:var(--t-mono-sm);color:var(--text)}
td ul{display:grid;gap:2px}
.policy{padding:var(--g2) var(--g4);border-top:1px solid var(--outline-variant);font:var(--t-mono-sm);color:var(--text-variant)}
.toolbar{display:none;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--g3);padding:var(--g3)}
.js .toolbar{display:flex}
.chips{display:flex;flex-wrap:wrap;align-items:center;gap:var(--g1)}
.right-tools{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:var(--g2);flex:1}
button{font:var(--t-label-lg);font-variant-numeric:tabular-nums;cursor:pointer;padding:var(--g1) var(--g3);border-radius:var(--r);border:1px solid var(--outline-variant);background:var(--surface-lowest);color:var(--text);transition:background var(--ease),color var(--ease),border-color var(--ease)}
button:hover{background:var(--surface-low)}
button.fchip[data-filter=critical]{color:var(--on-critical-container)}
button.fchip[data-filter=error]{color:var(--on-error-container)}
button.fchip[data-filter=warning]{color:var(--on-warning-container)}
button.fchip[data-filter=info]{color:var(--on-info-container)}
button.fchip[aria-pressed=true]{background:var(--primary);color:var(--on-primary);border-color:var(--primary)}
.toolbar input[type=search]{width:256px;max-width:100%;padding:var(--g1) var(--g3);border-radius:var(--r);border:1px solid var(--outline-variant);background:var(--surface-lowest);color:var(--text);font:var(--t-body-sm)}
.toolbar input::placeholder{color:var(--text-variant)}
.toolbar input:focus{border-color:var(--primary)}
.showing{font:var(--t-mono-sm);color:var(--text-variant)}
.modules{display:flex;flex-direction:column;gap:var(--g3)}
details.module{overflow:hidden}
details.module>summary{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--g3);padding:var(--g3) var(--g4);background:var(--surface-low);cursor:pointer;user-select:none;list-style:none;transition:background var(--ease)}
details.module>summary:hover{background:var(--surface)}
summary::-webkit-details-marker{display:none}
.mhead{display:flex;align-items:center;gap:var(--g2)}
.chev{width:16px;height:16px;color:var(--text-variant);transition:transform var(--ease)}
details[open]>summary .chev{transform:rotate(180deg)}
.mname{font:var(--t-mono-md);font-weight:600}
.mcounts{display:flex;flex-wrap:wrap;align-items:center;gap:var(--g3);font:var(--t-mono-sm);color:var(--text-variant)}
.mcounts .c-critical{color:var(--on-critical-container)}.mcounts .c-error{color:var(--on-error-container)}.mcounts .c-warning{color:var(--on-warning-container)}.mcounts .c-info{color:var(--on-info-container)}
.mcounts .on{font-weight:600}
.mcounts .clean{color:var(--on-pass-container);font-weight:400}
.module-body{border-top:1px solid var(--outline-variant)}
.empty{padding:var(--g4);font:var(--t-body-sm);color:var(--text-variant)}
ul.rows>li{padding:var(--g4);display:flex;flex-direction:column;gap:var(--g1)}
ul.rows>li+li{border-top:1px solid var(--outline-variant)}
.row-head{display:flex;flex-wrap:wrap;align-items:center;gap:var(--g2)}
.row-title{font:var(--t-title-sm);overflow-wrap:anywhere}
.loc{margin-left:auto;font:var(--t-mono-sm);color:var(--text-variant);overflow-wrap:anywhere;text-align:right}
.msg{font:var(--t-body-sm);color:var(--text);white-space:pre-wrap;overflow-wrap:anywhere}
.rec{font:var(--t-body-sm);color:var(--text-variant);overflow-wrap:anywhere}
.rec strong{color:var(--text);font-weight:500}
.occ{margin-left:auto;padding:2px var(--g2);background:var(--surface);color:var(--text);border:1px solid var(--outline-variant);border-radius:var(--r);font:var(--t-mono-sm)}
details.examples{margin-top:var(--g1)}
details.examples>summary{font:var(--t-label-lg);color:var(--primary);cursor:pointer;user-select:none}
details.examples>summary:hover{text-decoration:underline}
.ex-table{margin-top:var(--g1);border:1px solid var(--outline-variant);border-radius:var(--r);overflow:hidden;background:var(--surface-lowest)}
.ex-table td{padding:var(--g1) var(--g4);font:var(--t-mono-sm);color:var(--text)}
.ex-table td.idx{width:56px;color:var(--text-variant)}
.ex-table .exmsg,.ex-table .exrec{font:var(--t-body-sm);color:var(--text-variant);overflow-wrap:anywhere;white-space:pre-wrap}
.ex-table .row-title{font:var(--t-title-sm)}
.ex-table .exrec strong{color:var(--text);font-weight:500}
.more-bar{display:none;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--g3);padding:var(--g3) var(--g4);background:var(--surface-low);border-top:1px solid var(--outline-variant)}
.js .more-bar{display:flex}
details.examples>.more-bar{margin-top:var(--g2);border:1px solid var(--outline-variant);border-radius:var(--r)}
.more-note{font:var(--t-mono-sm);color:var(--text-variant)}
.more-btns{display:flex;align-items:center;gap:var(--g2)}
.js .beyond{display:none!important}
.zero-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--g2)}
@media (max-width:767px){.zero-grid{grid-template-columns:1fr}}
.zero-card{display:flex;align-items:center;justify-content:space-between;gap:var(--g2);padding:var(--g3) var(--g4)}
.zero-card .mcounts{color:var(--on-pass-container)}
.footer{border-top:1px solid var(--outline-variant);padding-top:var(--g4);display:flex;flex-direction:column;gap:var(--g1);font:var(--t-body-sm);color:var(--text-variant)}
.footer .cmd{font:var(--t-mono-sm);color:var(--text);overflow-wrap:anywhere}
.footer .cmd .ps{user-select:none}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
@media print{
body{background:#fff!important;color:#000!important}
.page{max-width:none;padding:0}
.toolbar,.js .toolbar,.more-bar,.js .more-bar{display:none!important}
ul.rows>li.beyond,ul.rows>li[hidden]{display:flex!important}
tbody.paged>tr.beyond,tbody>tr[hidden]{display:table-row!important}
details.module[hidden]{display:block!important}
details::details-content{content-visibility:visible;display:block;block-size:auto}
.chev{display:none}
.card,.banner,details.module,ul.rows>li{break-inside:avoid}
*{-webkit-print-color-adjust:exact;print-color-adjust:exact}
}
`;

/**
 * Whether a row matches the severity filter and the search text. Pure: the inline script calls it for every row,
 * including rows hidden behind "Show next 50", so search and filters never miss a finding.
 *
 * @param severity - Row severity
 * @param haystack - Lower-case search index of the row
 * @param filter - `"all"`, or the one severity the toolbar is filtered to
 * @param query - Lower-case search text, or ""
 */
export function rowMatches(severity: string, haystack: string, filter: string, query: string): boolean {
  if (filter !== "all" && filter !== severity) return false;
  return query === "" || haystack.indexOf(query) !== -1;
}

/**
 * How many rows of a list to show. While a filter or a search is active every matching row is shown; otherwise only
 * the first `limit`.
 *
 * @param matching - Rows that pass the filters
 * @param limit - Rows the reader has asked to see so far
 * @param filtering - True while a severity filter or a search is active
 */
export function pageLimit(matching: number, limit: number, filtering: boolean): number {
  return filtering ? matching : Math.min(limit, matching);
}

/**
 * Labels of the "Show more" footer.
 *
 * @param matching - Rows that pass the filters
 * @param shown - Rows currently shown
 * @param step - Rows added by "Show next"
 */
export function moreLabels(matching: number, shown: number, step: number): { next: string; all: string; note: string } {
  return {
    next: `Show next ${Math.min(step, Math.max(0, matching - shown))}`,
    all: `Show all ${matching}`,
    note: `Showing rows 1\u2013${shown} of ${matching} (${Math.max(0, matching - shown)} hidden to preserve page performance)`,
  };
}

/** Rows added by one click on "Show next". */
export const PAGE_STEP = 50;

/**
 * The inline script: severity filter, search, expand/collapse all, "Showing X of Y", and "Show next / Show all" for
 * long lists. It is progressive enhancement only (the page is complete and its sections open and close without it), it
 * embeds no project data, and it binds events with `addEventListener`. Its pure helpers are the functions above,
 * injected as source so the tests exercise the code that ships.
 */
export const HTML_REPORT_SCRIPT = `
${rowMatches.toString()}
${pageLimit.toString()}
${moreLabels.toString()}
(function () {
  var FIRST = ${FIRST_ROWS}, STEP = ${PAGE_STEP};
  var filter = "all", query = "";
  var all = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };
  document.documentElement.classList.add("js");
  var items = all("#modules .issue");
  var groups = all("#modules li.group");
  var examples = all("#modules details.examples");
  var modules = all("#modules details.module");
  var pagers = all("#modules .paged").map(function (list) {
    var scope = list.closest("details.examples, .module-body");
    var bar = scope ? Array.prototype.filter.call(scope.children, function (c) { return c.classList.contains("more-bar"); })[0] || null : null;
    return { list: list, rows: Array.prototype.slice.call(list.children), limit: FIRST, bar: bar };
  });
  var counter = document.getElementById("count");
  var search = document.getElementById("search");
  var chips = all("button.fchip");

  function matches(el) {
    return rowMatches(el.getAttribute("data-sev"), el.getAttribute("data-search") || "", filter, query);
  }
  function anyVisible(container) { return container.querySelector(".issue:not([hidden])") !== null; }
  function apply() {
    var on = filter !== "all" || query !== "", shown = 0;
    items.forEach(function (el) { var ok = matches(el); el.hidden = !ok; if (ok) shown += 1; });
    groups.forEach(function (g) { g.hidden = !anyVisible(g); });
    examples.forEach(function (d) { if (on && anyVisible(d)) d.open = true; });
    modules.forEach(function (m) {
      var any = anyVisible(m);
      m.hidden = on && !any;
      if (on && any) m.open = true;
    });
    pagers.forEach(function (p) {
      var rows = p.rows.filter(function (r) { return !r.hidden; });
      var n = pageLimit(rows.length, p.limit, on);
      p.rows.forEach(function (r) { r.classList.remove("beyond"); });
      rows.forEach(function (r, i) { if (i >= n) r.classList.add("beyond"); });
      if (p.bar) {
        p.bar.hidden = n >= rows.length;
        var labels = moreLabels(rows.length, n, STEP);
        p.bar.querySelector(".more-note").textContent = labels.note;
        p.bar.querySelector("[data-more=next]").textContent = labels.next;
        p.bar.querySelector("[data-more=all]").textContent = labels.all;
      }
    });
    if (counter) counter.textContent = "Showing " + shown + " of " + items.length;
  }
  function setAll(open) { modules.concat(examples).forEach(function (d) { d.open = open; }); }

  chips.forEach(function (chip) {
    chip.addEventListener("click", function () {
      filter = chip.getAttribute("data-filter");
      chips.forEach(function (c) { c.setAttribute("aria-pressed", c === chip ? "true" : "false"); });
      apply();
    });
  });
  if (search) search.addEventListener("input", function () { query = search.value.trim().toLowerCase(); apply(); });
  var expand = document.getElementById("expand-all"), collapse = document.getElementById("collapse-all");
  if (expand) expand.addEventListener("click", function () { setAll(true); });
  if (collapse) collapse.addEventListener("click", function () { setAll(false); });
  pagers.forEach(function (p) {
    if (!p.bar) return;
    p.bar.querySelector("[data-more=next]").addEventListener("click", function () { p.limit += STEP; apply(); });
    p.bar.querySelector("[data-more=all]").addEventListener("click", function () { p.limit = Infinity; apply(); });
  });

  var before = null;
  window.addEventListener("beforeprint", function () {
    var every = modules.concat(examples);
    before = every.map(function (d) { return d.open; });
    setAll(true);
  });
  window.addEventListener("afterprint", function () {
    if (!before) return;
    modules.concat(examples).forEach(function (d, i) { d.open = before[i]; });
    before = null;
  });

  apply();
})();
`;
