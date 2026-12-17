import { describe, expect, test } from "vitest";
import { formatHtml } from "../../../src/cli/formatters.js";
import { CONTRAST_PAIRS, HTML_REPORT_CSS, HTML_REPORT_SCRIPT, PAGE_STEP, moreLabels, pageLimit, rowMatches } from "../../../src/cli/html-report-assets.js";
import { FIRST_ROWS, GROUP_MIN, buildModel, buildRows } from "../../../src/cli/html-report-model.js";
import type { AuditReport } from "../../../src/cli/types.js";

interface IssueInput {
  code?: string;
  severity: string;
  title?: string;
  message?: string;
  recommendation?: string;
  file?: string;
  line?: number;
}

const issue = (i: IssueInput): Record<string, unknown> => ({
  code: i.code ?? "CODE_X",
  severity: i.severity,
  title: i.title ?? "A title",
  message: i.message ?? "A message",
  tags: [],
  ...(i.recommendation === undefined ? {} : { recommendation: i.recommendation }),
  ...(i.file === undefined ? {} : { location: { file: i.file, ...(i.line === undefined ? {} : { line: i.line }) } }),
});

const mod = (issues: Record<string, unknown>[], extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  status: issues.length > 0 ? "issues" : "ok",
  issues,
  ...extra,
});

function report(modules: Record<string, unknown>, extra: Partial<AuditReport> = {}): AuditReport {
  const all = Object.values(modules)
    .flatMap((m) => ((m as { issues?: unknown[] }).issues ?? []))
    .filter((i): i is { severity: string } => typeof i === "object" && i !== null && "severity" in i);
  const count = (s: string): number => all.filter((i) => i.severity === s).length;
  return {
    timestamp: Date.UTC(2026, 11, 17, 10, 0, 0),
    projectRoot: "/proj",
    summary: { total: all.length, critical: count("critical"), error: count("error"), warning: count("warning"), info: count("info") },
    modules,
    ...extra,
  };
}

/** The `<details class="module">` block of one module. */
const moduleBlock = (html: string, name: string): string => {
  const start = html.indexOf(`<span class="mname">${name}</span>`);
  return html.slice(html.lastIndexOf("<details class=\"module", start), html.indexOf("</div></details>", start) + 16);
};

const scanModule = (statuses: string[], exitCode = 0): Record<string, unknown> => ({
  ...mod([]),
  scan: {
    mode: "build",
    exitCode,
    hasBlockingIssues: false,
    scannerCoverage: statuses.map((status, n) => ({ scanner: `scanner-${n}`, status, scannedInputs: [], skippedInputs: [], diagnostics: [] })),
  },
});

describe("formatHtml header and score", () => {
  test("shows tool version, path, UTC scan time, exit pill with meaning and the legend", () => {
    const html = formatHtml(report({ m: mod([]) }, { exitCode: 3 }));
    expect(html).toContain("<h1>Muraqib Audit Report</h1>");
    expect(html).toMatch(/<span class="version">v\d+\.\d+\.\d+/);
    expect(html).toContain("<b>Path:</b><span class=\"mono\">/proj</span>");
    expect(html).toContain("<b>Scanned:</b>");
    expect(html).toContain("2026-12-17 10:00:00 UTC");
    expect(html).toContain('datetime="2026-12-17T10:00:00.000Z"');
    expect(html).toContain('exit-pill tone-warning">Exit code <strong>3</strong> · Scanner failed');
    expect(html).toContain("Exit codes: 0 pass · 1 blocking · 3 scanner failed");
  });

  test("exit pill is green for 0 and red for 1; the code is derived from the summary when absent", () => {
    expect(formatHtml(report({ m: mod([issue({ severity: "warning" })]) }))).toContain('exit-pill tone-pass">Exit code <strong>0</strong> · Pass');
    expect(formatHtml(report({ m: mod([issue({ severity: "error" })]) }))).toContain('exit-pill tone-error">Exit code <strong>1</strong> · Blocking findings');
  });

  test("shows no duration (the report has none) and an unknown time as unknown", () => {
    const html = formatHtml(report({ m: mod([]) }, { timestamp: Number.NaN }));
    expect(html).not.toMatch(/duration/i);
    expect(html).toContain('datetime="unknown">unknown</time>');
  });

  test("score block reuses the scorecard: score, grade, sub-scores and the critical cap", () => {
    const html = formatHtml(report({ "security-guard": mod([issue({ severity: "critical" })]) }));
    expect(html).toContain("59<small>/100</small>");
    expect(html).toContain('grade-sq grade-F"');
    expect(html).toContain("Score capped at 59");
    for (const label of ["Security", "Dependencies", "Code Quality"]) expect(html).toContain(`<h3>${label}</h3>`);
    expect(html).toContain("critical 1 · high 0");
    expect(html).toContain("Grade F");
  });

  test("counters come from the report summary, not from constants", () => {
    const html = formatHtml(report({ m: mod([]) }, { summary: { total: 99, critical: 11, error: 22, warning: 33, info: 33 } }));
    for (const [n, label] of [[99, "Total issues"], [11, "Critical"], [22, "Error"], [33, "Warning"], [33, "Info"]] as const) {
      expect(html).toContain(`<div class="n">${n}</div><div class="l">${label}</div>`);
    }
    expect(html).toContain("Critical (11)");
    expect(html).toContain("Showing 0 of 0"); // Y is the number of rendered findings
  });
});

describe("formatHtml blocking findings and PASS banner", () => {
  test("lists only critical and error, critical first, each with code, title, location and recommendation", () => {
    const html = formatHtml(report({
      m: mod([
        issue({ code: "ERR_ONE", severity: "error", title: "Err title", file: "src/e.ts", line: 9, recommendation: "Fix e" }),
        issue({ code: "WARN_ONE", severity: "warning" }),
        issue({ code: "CRIT_ONE", severity: "critical", title: "Crit title" }),
      ]),
    }));
    const block = html.slice(html.indexOf('id="blocking"'), html.indexOf("</section>", html.indexOf('id="blocking"')));
    expect(block).toContain("Blocking findings (2)");
    expect(block.indexOf("CRIT_ONE")).toBeLessThan(block.indexOf("ERR_ONE"));
    expect(block).not.toContain("WARN_ONE");
    expect(block).toContain("src/e.ts:9");
    expect(block).toContain("Fix e");
    expect(block).toContain('href="#i-3"');
    expect(html).not.toContain('<div class="pass-banner">');
  });

  test("zero findings: green PASS banner with the real module count, score 100 grade A", () => {
    const html = formatHtml(report({ one: mod([]), two: mod([]), three: mod([]) }));
    expect(html).toContain('<span class="tag">PASS</span>');
    expect(html).toContain("No critical or error finding in 3 modules that ran.");
    expect(html).toContain("All files analysed.");
    expect(html).not.toContain("All scanners succeeded");
    expect(html).toContain("100<small>/100</small>");
    expect(html).toContain('grade-sq grade-A"');
    expect(html).toContain("No issues found.");
    expect(html).not.toContain("Score capped");
    expect(html).not.toContain('id="blocking"');
  });

  test("the banner states the real number of modules when the run was filtered with -m", () => {
    expect(formatHtml(report({ only: mod([]) }))).toContain("in 1 module that ran.");
    expect(formatHtml(report({ a: mod([]), b: mod([]) }))).toContain("in 2 modules that ran.");
    expect(formatHtml(report({ a: mod([]), b: mod([]) }))).not.toMatch(/all modules/i);
  });

  test("non-blocking warnings and info are counted in the banner", () => {
    const html = formatHtml(report({ m: mod([issue({ severity: "warning" }), issue({ severity: "info" }), issue({ severity: "info" })]) }));
    expect(html).toContain("1 warning(s) and 2 info finding(s) do not block.");
  });

  test("does not claim 'All files analysed' when files were not analysed or skipped", () => {
    const notAnalysed = formatHtml(report({ m: mod([]) }, { notAnalysed: { "dead-code-guard": { files: 12, extensions: { js: 12 } } } }));
    expect(notAnalysed).not.toContain("All files analysed.");
    expect(notAnalysed).toContain("Some files were not analysed");
    const rulesOnly = formatHtml(report({ m: mod([]) }, { notAnalysed: { "async-guard": { files: 0, extensions: {}, rulesNotApplied: { X: { files: 1, extensions: { js: 1 } } } } } }));
    expect(rulesOnly).not.toContain("All files analysed.");
    const skipped = formatHtml(report({ m: mod([]) }, { skipped: { files: 1, reasons: { tooLarge: 1 } } }));
    expect(skipped).not.toContain("All files analysed.");
    const emptySummary = formatHtml(report({ m: mod([]) }, { notAnalysed: { "async-guard": { files: 0, extensions: {} } } }));
    expect(emptySummary).toContain("All files analysed.");
  });

  test("claims 'All scanners succeeded' only when the scan layer ran and every scanner succeeded", () => {
    expect(formatHtml(report({ scan: scanModule(["success", "success"]) }))).toContain("All scanners succeeded.");
    const partial = formatHtml(report({ scan: scanModule(["success", "partial"]) }));
    expect(partial).not.toContain("All scanners succeeded");
    expect(partial).toContain("Scanner coverage is incomplete");
    expect(formatHtml(report({ m: mod([]) }))).not.toContain("scanners");
  });

  test("no PASS banner when a scanner failed (exit 3) or policy blocks (exit 1) without a listed finding", () => {
    const failed = formatHtml(report({ scan: scanModule(["failed"], 3) }, { exitCode: 3 }));
    expect(failed).not.toContain("PASS");
    expect(failed).toContain("A scanner failed (exit code 3)");
    const policy = formatHtml(report({ m: mod([issue({ severity: "warning" })]) }, { exitCode: 1 }));
    expect(policy).not.toContain("PASS");
    expect(policy).toContain("comes from policy");
  });
});

describe("formatHtml notices and scanner coverage", () => {
  test("shows the NOTICE bar for not-analysed, skipped and ignored", () => {
    const html = formatHtml(report({ m: mod([]) }, {
      notAnalysed: { "dead-code-guard": { files: 12, extensions: { js: 12 } } },
      skipped: { files: 2, reasons: { tooLarge: 2 } },
      ignored: { issues: 5, files: 1 },
    }));
    expect(html).toContain('<span class="tag">NOTICE</span>');
    expect(html).toContain("12 .js file(s) not analysed by dead-code-guard");
    expect(html).toContain("2 file(s) skipped");
    expect(html).toContain("5 issue(s) hidden by .muraqibignore");
    expect(formatHtml(report({ m: mod([]) }))).not.toContain("NOTICE");
  });

  test("renders the coverage table with real status chips and notes, escaped, only when the scan layer ran", () => {
    const html = formatHtml(report({
      scan: {
        ...mod([]),
        scan: {
          mode: "prod",
          exitCode: 0,
          hasBlockingIssues: false,
          scannerCoverage: [
            { scanner: "osv", status: "partial", scannedInputs: ["safe@1.0.0"], skippedInputs: ["unknown@^2"], diagnostics: ['Net <b>down</b> "x"'] },
            { scanner: "docker", status: "success", scannedInputs: [], skippedInputs: [], diagnostics: [] },
            { scanner: "compat", status: "failed", scannedInputs: [], skippedInputs: [], diagnostics: [] },
            { scanner: "other", status: "unavailable", scannedInputs: [], skippedInputs: [], diagnostics: [] },
          ],
        },
      },
    }));
    expect(html).toContain("Scanner coverage");
    expect(html).toContain("Coverage Status");
    expect(html).toContain('<span class="status tone-warning">partial</span>');
    expect(html).toContain('<span class="status tone-pass">success</span>');
    expect(html).toContain('<span class="status tone-error">failed</span>');
    expect(html).toContain('<span class="status tone-muted">unavailable</span>');
    expect(html).toContain("Net &lt;b&gt;down&lt;/b&gt; &quot;x&quot;");
    expect(html).toContain("Scanned: safe@1.0.0");
    expect(html).toContain("Skipped: unknown@^2");
    expect(html).toContain("&mdash;");
    expect(html).toContain('<span class="mono">prod</span>');
    expect(formatHtml(report({ m: mod([]) }))).not.toContain("Scanner coverage");
  });
});

describe("formatHtml modules", () => {
  test("a module is open and chipped BLOCKING only with error or critical issues; others get their worst severity or PASS", () => {
    const html = formatHtml(report({
      "crit-mod": mod([issue({ severity: "critical" })]),
      "err-mod": mod([issue({ severity: "error" })]),
      "warn-mod": mod([issue({ severity: "warning" })]),
      "info-mod": mod([issue({ severity: "info" })]),
      "empty-mod": mod([]),
    }));
    for (const name of ["crit-mod", "err-mod"]) {
      expect(moduleBlock(html, name)).toMatch(/^<details class="module is-blocking" open>/);
      expect(moduleBlock(html, name)).toContain("Blocking</span>");
    }
    expect(moduleBlock(html, "warn-mod")).toMatch(/^<details class="module">/);
    expect(moduleBlock(html, "warn-mod")).toContain('st-warning">Warning</span>');
    expect(moduleBlock(html, "info-mod")).toContain('st-info">Info</span>');
    expect(moduleBlock(html, "empty-mod")).toContain('st-pass">Pass</span>');
    expect(moduleBlock(html, "empty-mod")).toContain("No issues found.");
    expect(moduleBlock(html, "empty-mod")).toMatch(/^<details class="module">/);
  });

  test("modules with critical/error come first, the others keep report order", () => {
    const html = formatHtml(report({
      "a-clean": mod([]),
      "b-warn": mod([issue({ severity: "warning" })]),
      "c-error": mod([issue({ severity: "error" })]),
      "d-info": mod([issue({ severity: "info" })]),
      "e-crit": mod([issue({ severity: "critical" })]),
    }));
    const order = ["c-error", "e-crit", "a-clean", "b-warn", "d-info"].map((name) => html.indexOf(`<span class="mname">${name}</span>`));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.every((position) => position > 0)).toBe(true);
    expect(buildModel(report({ x: mod([]), y: mod([issue({ severity: "error" })]) })).modules.map((m) => m.name)).toEqual(["y", "x"]);
  });

  test("module header shows per-severity counts with full words", () => {
    const html = formatHtml(report({ m: mod([issue({ severity: "error" }), issue({ severity: "error" }), issue({ severity: "info" })]) }));
    expect(html).toContain('st-error">2 Error</span>');
    expect(html).toContain('st-info">1 Info</span>');
  });

  test("every finding row shows severity word, code, title, file:line, message and recommendation", () => {
    const html = formatHtml(report({
      m: mod([
        issue({ code: "ONE", severity: "warning", title: "T1", message: "Message one", recommendation: "Fix one", file: "src/a.ts", line: 12 }),
        issue({ code: "TWO", severity: "info", title: "T2", message: "Message two", file: "tsconfig.json" }),
        issue({ code: "THREE", severity: "error", title: "T3", message: "No location" }),
      ], { message: "Module summary line" }),
    }));
    for (const text of ["Warning</span>", "ONE", "T1", "src/a.ts:12", "Message one", "Fix one", "tsconfig.json", "Message two", "No location", "Module summary line", 'id="i-1"', 'id="i-3"', "Showing 3 of 3"]) {
      expect(html).toContain(text);
    }
    // rows inside a module are sorted by severity
    const rows = html.slice(html.indexOf('id="modules"'));
    const at = (title: string): number => rows.indexOf(`row-title">${title}<`);
    expect(at("T3")).toBeLessThan(at("T1"));
    expect(at("T1")).toBeLessThan(at("T2"));
  });

  test("skips non-audit modules and unreadable issues, and tolerates odd shapes", () => {
    const html = formatHtml(report({
      "ai-advisory": { advisory: "hello" },
      text: "nope",
      odd: { issues: ["x", null, {}, { severity: "weird", title: "Odd one" }, { message: "only message" }] },
      noRec: { issues: [{ code: "C", severity: "info", title: "T", message: "M", recommendation: "" }] },
    }));
    expect(html).not.toContain("hello");
    expect(html).not.toContain('mname">ai-advisory');
    expect(html).toContain("Odd one");
    expect(html).toContain("only message");
    expect(html).not.toContain("Recommendation:");
    expect(html).toContain("Showing 3 of 3");
  });
});

describe("repeated findings are grouped", () => {
  const dups = (n: number, extra: Partial<IssueInput> = {}): Record<string, unknown>[] =>
    Array.from({ length: n }, (_, i) => issue({ code: "DUP_VERSION", severity: "info", title: "Duplicate package versions", message: `dup message ${i}`, file: `pkg-${i}/package.json`, line: i + 1, ...extra }));

  test("one row per code and severity with 'N× occurrences' and every real location", () => {
    const n = GROUP_MIN + 4;
    const html = formatHtml(report({ m: mod([...dups(n), issue({ code: "DUP_VERSION", severity: "warning", message: "a warning" })]) }));
    expect(html.match(/<li class="row group"/g)).toHaveLength(1);
    expect(html).toContain(`${n}&times; occurrences`);
    expect(html).toContain(`Show ${n} example locations`);
    for (let i = 0; i < n; i += 1) {
      expect(html).toContain(`pkg-${i}/package.json:${i + 1}`);
      expect(html).toContain(`dup message ${i}`);
    }
    expect(html).toContain("a warning"); // a different severity of the same code is its own row
    expect(html).toContain(`Showing ${n + 1} of ${n + 1}`);
  });

  test("a title and recommendation shared by all members are shown once; differing ones stay on each member", () => {
    const visible = (html: string): string => html.replace(/data-search="[^"]*"/g, "");
    const same = visible(formatHtml(report({ m: mod(dups(GROUP_MIN, { message: "same msg", recommendation: "same rec" })) })));
    expect(same.match(/same msg/g)).toHaveLength(1);
    expect(same.match(/same rec/g)).toHaveLength(1);
    const varied = formatHtml(report({ m: mod(Array.from({ length: GROUP_MIN }, (_, i) => issue({ code: "V", severity: "warning", title: `Title ${i}`, message: `Msg ${i}`, recommendation: `Rec ${i}`, file: `f${i}.ts` }))) }));
    expect(varied).toContain("Repeated finding (details differ)");
    for (let i = 0; i < GROUP_MIN; i += 1) for (const text of [`Title ${i}`, `Msg ${i}`, `Rec ${i}`, `f${i}.ts`]) expect(varied).toContain(text);
  });

  test("members without a location show their title; fewer than GROUP_MIN stay separate rows", () => {
    const noLoc = formatHtml(report({ m: mod(Array.from({ length: GROUP_MIN }, (_, i) => issue({ code: "N", severity: "info", title: `Same title`, message: `m${i}` }))) }));
    expect(noLoc).toContain(`Show ${GROUP_MIN} example locations`);
    const two = formatHtml(report({ m: mod(dups(GROUP_MIN - 1)) }));
    expect(two).not.toContain("example locations");
    expect(buildRows(buildModel(report({ m: mod(dups(GROUP_MIN)) })).modules[0]?.issues ?? [])).toHaveLength(1);
  });

  test("a module with more than FIRST_ROWS rows has a hidden-until-JS 'more' bar; every row is still in the HTML", () => {
    const total = FIRST_ROWS + 15;
    const many = Array.from({ length: total }, (_, i) => issue({ code: `C_${i}`, severity: "warning", message: `unique needle ${i}`, file: `f${i}.ts` }));
    const html = formatHtml(report({ m: mod(many), small: mod([issue({ severity: "info" })]) }));
    expect(html.match(/<li class="row issue"/g)).toHaveLength(total + 1);
    for (let i = 0; i < total; i += 1) expect(html).toContain(`unique needle ${i}`);
    expect(html).toContain(`Showing ${FIRST_ROWS} of ${total} rows`);
    expect(html).toContain(`data-more="next">Show next ${Math.min(PAGE_STEP, total - FIRST_ROWS)}</button>`);
    expect(html).toContain(`data-more="all">Show all ${total}</button>`);
    expect(html.match(/class="more-bar"/g)).toHaveLength(1);
    // rows beyond the first page are searchable: each carries its own search index
    const lastRow = html.slice(html.indexOf(`data-search="c_${total - 1} `));
    expect(lastRow).toContain(`unique needle ${total - 1}`);
    // no row is hidden in the markup itself: pagination is applied by the script only
    expect(html).not.toMatch(/<li class="row issue"[^>]*hidden/);
    expect(html).not.toContain('class="beyond');
  });
});

describe("search, pagination and print", () => {
  const all = { critical: true, error: true, warning: true, info: true };

  test("rowMatches applies severity chips and the search text to any row", () => {
    expect(rowMatches("error", "sec_sql src/a.ts boom", all, "")).toBe(true);
    expect(rowMatches("error", "sec_sql src/a.ts boom", all, "src/a.ts")).toBe(true);
    expect(rowMatches("error", "sec_sql src/a.ts boom", all, "nope")).toBe(false);
    expect(rowMatches("info", "x", { ...all, info: false }, "")).toBe(false);
    expect(rowMatches("unknown", "x", all, "")).toBe(false);
  });

  test("pageLimit shows only the first page, but every match while filtering (so hidden rows are searchable)", () => {
    expect(pageLimit(100, FIRST_ROWS, false)).toBe(FIRST_ROWS);
    expect(pageLimit(5, FIRST_ROWS, false)).toBe(5);
    expect(pageLimit(100, FIRST_ROWS, true)).toBe(100);
    expect(pageLimit(100, Infinity, false)).toBe(100);
  });

  test("moreLabels counts what is left", () => {
    expect(moreLabels(100, 10, 50)).toEqual({ next: "Show next 50", all: "Show all 100", note: "Showing 10 of 100 rows" });
    expect(moreLabels(30, 10, 50).next).toBe("Show next 20");
    expect(moreLabels(30, 30, 50).next).toBe("Show next 0");
  });

  test("the shipped script embeds those same functions and they run standalone", () => {
    for (const name of ["rowMatches", "pageLimit", "moreLabels"]) expect(HTML_REPORT_SCRIPT).toContain(`function ${name}(`);
    const run = new Function(`${HTML_REPORT_SCRIPT.slice(0, HTML_REPORT_SCRIPT.indexOf("(function () {"))}; return [rowMatches("info", "abc", {info:true}, "b"), pageLimit(9, 3, true), moreLabels(9, 3, 50).next];`);
    expect(run()).toEqual([true, 9, "Show next 6"]);
  });

  test("print reveals every row: paging, filters and closed sections do not apply", () => {
    const print = HTML_REPORT_CSS.slice(HTML_REPORT_CSS.indexOf("@media print"));
    expect(print).toMatch(/\.js \.beyond,\.beyond\{display:list-item!important\}/);
    expect(print).toContain("li.row[hidden]");
    expect(print).toContain("details.module[hidden]");
    expect(print).toContain("details::details-content{content-visibility:visible");
    expect(print).toMatch(/\.toolbar,\.js \.toolbar,\.more-bar,\.js \.more-bar\{display:none!important\}/);
    expect(HTML_REPORT_SCRIPT).toContain('addEventListener("beforeprint"');
    expect(HTML_REPORT_SCRIPT).toContain("setAll(true)");
    // pagination is a class added by the script only under .js, never by the server
    expect(HTML_REPORT_CSS).toContain(".js .beyond{display:none}");
  });

  test("the toolbar and the more bar are hidden without JavaScript", () => {
    expect(HTML_REPORT_CSS).toMatch(/\.toolbar\{display:none/);
    expect(HTML_REPORT_CSS).toMatch(/\.js \.toolbar\{display:flex\}/);
    expect(HTML_REPORT_CSS).toMatch(/\.more-bar\{display:none/);
  });
});

describe("formatHtml escaping", () => {
  const XSS_MESSAGE = '<script>alert(1)</script> "><img src=x onerror=alert(2)>';
  const XSS_FILE = '"><img src=x onerror=alert(3)>.ts';

  test("escapes project strings in content, attributes and the search index", () => {
    const html = formatHtml(report({
      "<evil-mod>": mod([
        issue({ code: "<C&D>", severity: "error", title: "<b>t</b>", message: XSS_MESSAGE, file: XSS_FILE, line: 7, recommendation: '<a href="javascript:1">r</a>' }),
      ], { message: "<i>module msg</i>" }),
    }, { projectRoot: '/p"><script>alert(4)</script>' }));
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>t</b>");
    expect(html).not.toContain("<evil-mod>");
    expect(html).not.toContain("<i>module msg</i>");
    expect(html).not.toContain("alert(4)</script>");
    expect(html).not.toContain('"><img');
    expect(html).not.toContain('<a href="javascript');
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &quot;&gt;&lt;img src=x onerror=alert(2)&gt;");
    expect(html).toContain("&quot;&gt;&lt;img src=x onerror=alert(3)&gt;.ts:7");
    expect(html).toContain("&lt;c&amp;d&gt;");
  });

  test("escapes grouped members too", () => {
    const html = formatHtml(report({
      m: mod(Array.from({ length: GROUP_MIN }, (_, i) => issue({ code: "G", severity: "info", title: "<img src=x onerror=1>", message: `"><script>alert(${i})</script>`, file: `a"><b>${i}.ts` }))),
    }));
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>0.ts");
    expect(html).toContain("a&quot;&gt;&lt;b&gt;0.ts");
    expect(html.match(/<script/g)).toHaveLength(1);
  });

  test("every double quote inside a data-search attribute is escaped and no tag gets a handler attribute", () => {
    const html = formatHtml(report({ m: mod([issue({ severity: "info", message: 'a" onmouseover="x', file: 'f" b="c' })]) }));
    for (const attr of html.match(/data-search="[^"]*"/g) ?? []) expect(attr).not.toContain("onmouseover=\"");
    expect(html).toContain("a&quot; onmouseover=&quot;x");
    const markup = html.replace(/<script>[\s\S]*<\/script>/, "").replace(/="[^"]*"/g, '=""');
    expect(markup).not.toMatch(/<[^>]*\son[a-z]+=/);
  });
});

describe("formatHtml is self-contained and accessible", () => {
  const html = formatHtml(report({ m: mod([issue({ severity: "error", file: "src/a.ts" })]) }, { projectRoot: "/proj" }));

  test("has no external URL, font, image or script anywhere", () => {
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toMatch(/<link\b|<img\b|<iframe\b|@import|url\(|@font-face/i);
    expect([...html.matchAll(/\s(?:src|href)="([^"]*)"/g)].every((match) => (match[1] ?? "").startsWith("#"))).toBe(true);
    expect(html).not.toMatch(/<script[^>]*\ssrc=/i);
    expect(HTML_REPORT_SCRIPT).not.toMatch(/fetch\(|XMLHttpRequest|import\(|WebSocket/);
  });

  test("uses only system fonts, light theme and CSS custom properties from the tokens", () => {
    expect(html).toContain("--font-sans:system-ui");
    expect(html).toContain("--font-mono:ui-monospace");
    expect(html).toContain("--background:#F8F9FA");
    expect(html).toContain("--critical-container:#FEE2E2");
    expect(html).toContain("--r-badge:2px");
    expect(html).toContain("max-width:1120px");
    expect(html).toContain("font-variant-numeric:tabular-nums");
    expect(html).not.toMatch(/\bdir="rtl"|[\u0600-\u06FF]/);
  });

  test("uses native details/summary, a keyboard focus ring and one inline script with addEventListener", () => {
    expect(html).toContain("<details");
    expect(html).toContain("<summary>");
    expect(html).toContain(":focus-visible");
    expect(html.match(/<script>/g)).toHaveLength(1);
    expect(HTML_REPORT_SCRIPT).toContain("addEventListener");
    expect(html).toContain('<html lang="en">');
  });

  test("the footer shows the real reproduce command and does not claim unrecorded flags", () => {
    expect(html).toContain("npx -p @muraqib/core muraqib audit -p /proj -f html -o muraqib-report.html</pre>");
    expect(html).not.toContain("--env build --format");
    expect(html).toContain("does not record which modules or scan flags were used");
    expect(html).toContain("regex-based");
    expect(html).toContain("estimate");
  });

  test("every text/background colour pair has a contrast ratio of at least 4.5", () => {
    const luminance = (hex: string): number => {
      const channel = (offset: number): number => {
        const v = parseInt(hex.slice(offset, offset + 2), 16) / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
    };
    expect(CONTRAST_PAIRS.length).toBeGreaterThan(20);
    for (const [name, fg, bg] of CONTRAST_PAIRS) {
      const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
      expect(((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05), name).toBeGreaterThanOrEqual(4.5);
    }
  });
});
