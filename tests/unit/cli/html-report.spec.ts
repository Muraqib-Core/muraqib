import { describe, expect, test } from "vitest";
import { formatHtml } from "../../../src/cli/formatters.js";
import { CONTRAST_PAIRS, HTML_REPORT_CSS, HTML_REPORT_SCRIPT, PAGE_STEP, TOKENS, moreLabels, pageLimit, rowMatches } from "../../../src/cli/html-report-assets.js";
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

/** The `<details class="card module">` block of one module. */
const moduleBlock = (html: string, name: string): string => {
  const start = html.indexOf(`<span class="mname">${name}</span>`);
  return html.slice(html.lastIndexOf("<details class=\"card module", start), html.indexOf("</div></details>", start) + 16);
};

/** Text of the page without the search index attributes, so a string is counted where a reader sees it. */
const visible = (html: string): string => html.replace(/data-search="[^"]*"/g, "");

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
  test("header is a bordered card: title, version chip, Path and Scanned (UTC), exit pill with meaning and legend", () => {
    const html = formatHtml(report({ m: mod([]) }, { exitCode: 3 }));
    expect(html).toContain('<header class="card header">');
    expect(html).toContain("<h1>Muraqib Audit Report</h1>");
    expect(html).toMatch(/<span class="version">v\d+\.\d+\.\d+/);
    expect(html).toContain("Path: <strong>/proj</strong>");
    expect(html).toContain('Scanned: <strong><time datetime="2026-12-17T10:00:00.000Z">2026-12-17 10:00:00 UTC</time></strong>');
    expect(html).toContain('exit-pill tone-warning strong"><span class="ec">Exit code 3</span>');
    expect(html).toContain('<span class="meaning">Scanner failed</span>');
    expect(html).toContain("0 pass &middot; 1 blocking &middot; 3 scanner failed");
    expect(html).not.toMatch(/PATH:|<b>Path/);
  });

  test("exit pill is green for 0 and red for 1; the code is derived from the summary when absent", () => {
    expect(formatHtml(report({ m: mod([issue({ severity: "warning" })]) }))).toContain('exit-pill tone-pass strong"><span class="ec">Exit code 0</span><span class="sep" aria-hidden="true">|</span><span class="meaning">All checks passed');
    expect(formatHtml(report({ m: mod([issue({ severity: "error" })]) }))).toContain('exit-pill tone-error strong"><span class="ec">Exit code 1</span><span class="sep" aria-hidden="true">|</span><span class="meaning">Blocking findings detected');
  });

  test("shows no duration (the report has none) and an unknown time as unknown", () => {
    const html = formatHtml(report({ m: mod([]) }, { timestamp: Number.NaN }));
    expect(html).not.toMatch(/duration|\(\d+(\.\d+)?s\)/i);
    expect(html).toContain('datetime="unknown">unknown</time>');
  });

  test("score card is one row: number, tinted grade square and three sub-scores with tiny grade chips", () => {
    const html = formatHtml(report({ "security-guard": mod([issue({ severity: "critical" })]) }));
    expect(html).toContain('<span class="v">59</span><span class="of">/100</span>');
    expect(html).toMatch(/grade-sq tone-error strong" role="img" aria-label="Grade F">F<\/span>/);
    expect(html).toContain('<span class="nm">Security</span><div class="val"><span>59</span><span class="gchip tone-error" aria-label="Grade F">F</span>');
    expect(html).toContain('<span class="nm">Dependencies</span>');
    expect(html).toContain('<span class="nm">Code Quality</span><div class="val"><span>100</span><span class="gchip tone-pass"');
    expect(html).toContain("capped at 59");
  });

  test("score card has no 'Grade B' text chips, no domain breakdown text and no formula sentence", () => {
    const html = visible(formatHtml(report({ m: mod([issue({ severity: "error" }), issue({ severity: "warning" })]) })));
    expect(html).not.toMatch(/Grade [A-F]</);
    expect(html).not.toContain("critical 0 · high");
    expect(html).not.toContain("Starting from 100");
    expect(html).not.toContain("informational finding(s) are not scored");
    expect(html).not.toContain("Score capped at");
  });

  test("grade tones: A pass, B info, C and D warning, F error", () => {
    const tone = (issues: Record<string, unknown>[]): string => /grade-sq (tone-\w+)/.exec(formatHtml(report({ m: mod(issues) })))?.[1] ?? "";
    expect(tone([])).toBe("tone-pass");
    expect(tone(Array.from({ length: 4 }, () => issue({ severity: "warning" })))).toBe("tone-info"); // 100 - 4*4 = 84 -> B
    expect(tone(Array.from({ length: 8 }, () => issue({ severity: "warning" })))).toBe("tone-warning"); // 68 -> D
    expect(tone([issue({ severity: "critical" })])).toBe("tone-error");
  });

  test("counters are plain numbers in ONE card, from the summary and not from constants", () => {
    const html = formatHtml(report({ m: mod([]) }, { summary: { total: 99, critical: 11, error: 22, warning: 33, info: 33 } }));
    expect(html.match(/class="card counters col-5"/g)).toHaveLength(1);
    expect(html).not.toMatch(/class="card counter /);
    for (const [n, label] of [[99, "Total"], [11, "Critical"], [22, "Error"], [33, "Warning"], [33, "Info"]] as const) {
      expect(html).toContain(`<span class="lbl-sm">${label}</span><span class="n">${n}</span>`);
    }
  });
});

describe("formatHtml blocking findings and PASS banner", () => {
  test("blocking card: red band, count note, rows with code, title, location and 'Recommendation:'; no module line, no details link", () => {
    const html = formatHtml(report({
      m: mod([
        issue({ code: "ERR_ONE", severity: "error", title: "Err title", file: "src/e.ts", line: 9, recommendation: "Fix e" }),
        issue({ code: "WARN_ONE", severity: "warning" }),
        issue({ code: "CRIT_ONE", severity: "critical", title: "Crit title" }),
      ]),
    }));
    const block = html.slice(html.indexOf('id="blocking"'), html.indexOf("</section>", html.indexOf('id="blocking"')));
    expect(block).toContain('<h2 id="h-block">Blocking findings (Exit Code 1)</h2>');
    expect(block).toContain("2 blocking issues must be resolved");
    expect(block.indexOf("CRIT_ONE")).toBeLessThan(block.indexOf("ERR_ONE"));
    expect(block).not.toContain("WARN_ONE");
    expect(block).toContain('<code class="loc">src/e.ts:9</code>');
    expect(block).toContain("<strong>Recommendation:</strong> Fix e");
    expect(block).not.toContain("details</a>");
    expect(block).not.toContain('class="mono"');
    expect(block).not.toMatch(/<a /);
    expect(html).not.toContain('<section class="banner tone-pass"');
    expect(formatHtml(report({ m: mod([issue({ severity: "error" })]) }))).toContain("1 blocking issue must be resolved");
  });

  test("zero findings: green PASS banner with the real module count, score 100 grade A", () => {
    const html = formatHtml(report({ one: mod([]), two: mod([]), three: mod([]) }));
    expect(html).toContain('<span class="tag tone-pass">PASS</span><span class="text">Zero findings in 3 modules that ran.</span>');
    expect(html).toContain("All files analysed");
    expect(html).not.toContain("All scanners succeeded");
    expect(html).toContain('<span class="v">100</span>');
    expect(html).toContain("tone-pass strong\" role=\"img\" aria-label=\"Grade A\"");
    expect(html).not.toContain('id="blocking"');
  });

  test("the banner states the real number of modules when the run was filtered with -m", () => {
    expect(formatHtml(report({ only: mod([]) }))).toContain("Zero findings in 1 module that ran.");
    expect(formatHtml(report({ a: mod([]), b: mod([]) }))).toContain("Zero findings in 2 modules that ran.");
    expect(formatHtml(report({ a: mod([]), b: mod([]) }))).not.toMatch(/all (12 )?(audit )?modules/i);
  });

  test("non-blocking warnings and info are counted in the banner", () => {
    const html = formatHtml(report({ m: mod([issue({ severity: "warning" }), issue({ severity: "info" }), issue({ severity: "info" })]) }));
    expect(html).toContain("No critical or error finding in 1 module that ran. 1 warning(s) and 2 info finding(s) do not block.");
  });

  test("does not claim 'All files analysed' when files were not analysed or skipped", () => {
    const notAnalysed = formatHtml(report({ m: mod([]) }, { notAnalysed: { "dead-code-guard": { files: 12, extensions: { js: 12 } } } }));
    expect(notAnalysed).not.toContain("All files analysed");
    expect(notAnalysed).toContain("Some files were not analysed; see the notice");
    const rulesOnly = formatHtml(report({ m: mod([]) }, { notAnalysed: { "async-guard": { files: 0, extensions: {}, rulesNotApplied: { X: { files: 1, extensions: { js: 1 } } } } } }));
    expect(rulesOnly).not.toContain("All files analysed");
    const skipped = formatHtml(report({ m: mod([]) }, { skipped: { files: 1, reasons: { tooLarge: 1 } } }));
    expect(skipped).not.toContain("All files analysed");
    const emptySummary = formatHtml(report({ m: mod([]) }, { notAnalysed: { "async-guard": { files: 0, extensions: {} } } }));
    expect(emptySummary).toContain("All files analysed");
  });

  test("claims 'All scanners succeeded' only when the scan layer ran and every scanner succeeded", () => {
    expect(formatHtml(report({ scan: scanModule(["success", "success"]) }))).toContain("All scanners succeeded");
    const partial = formatHtml(report({ scan: scanModule(["success", "partial"]) }));
    expect(partial).not.toContain("All scanners succeeded");
    expect(partial).toContain("Scanner coverage is incomplete");
    expect(formatHtml(report({ m: mod([]) }))).not.toContain("scanners succeeded");
  });

  test("no PASS banner when a scanner failed (exit 3) or policy blocks (exit 1) without a listed finding", () => {
    const failed = formatHtml(report({ scan: scanModule(["failed"], 3) }, { exitCode: 3 }));
    expect(failed).not.toContain(">PASS</span><span class=\"text\"");
    expect(failed).toContain("A scanner failed (exit code 3)");
    const policy = formatHtml(report({ m: mod([issue({ severity: "warning" })]) }, { exitCode: 1 }));
    expect(policy).not.toContain(">PASS</span><span class=\"text\"");
    expect(policy).toContain("comes from policy");
  });
});

describe("formatHtml notices and scanner coverage", () => {
  test("shows the amber NOTICE bar for not-analysed, skipped and ignored", () => {
    const html = formatHtml(report({ m: mod([]) }, {
      notAnalysed: { "dead-code-guard": { files: 12, extensions: { js: 12 } } },
      skipped: { files: 2, reasons: { tooLarge: 2 } },
      ignored: { issues: 5, files: 1 },
    }));
    expect(html).toContain('<section class="banner notice tone-warning" role="note"><div class="lead"><span class="tag tone-warning">NOTICE</span>');
    expect(html).toContain("12 .js file(s) not analysed by dead-code-guard");
    expect(html).toContain("2 file(s) skipped");
    expect(html).toContain("5 issue(s) hidden by .muraqibignore");
    expect(formatHtml(report({ m: mod([]) }))).not.toContain("NOTICE");
  });

  test("renders the coverage table with SUCCESS/PARTIAL/FAILED chips and real notes, escaped, only when the scan layer ran", () => {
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
    expect(html).toContain("Coverage Status");
    expect(html).toContain('<span class="badge tone-warning">partial</span>');
    expect(html).toContain('<span class="badge tone-pass">success</span>');
    expect(html).toContain('<span class="badge tone-error">failed</span>');
    expect(html).toContain('<span class="badge tone-muted">unavailable</span>');
    expect(html).toContain("Net &lt;b&gt;down&lt;/b&gt; &quot;x&quot;");
    expect(html).toContain("Scanned: safe@1.0.0");
    expect(html).toContain("Skipped: unknown@^2");
    expect(html).toContain("&mdash;");
    expect(html).toContain("Scan policy: prod &middot; scan exit code 0");
    expect(formatHtml(report({ m: mod([]) }))).not.toContain("Coverage Status");
  });
});

describe("formatHtml toolbar", () => {
  const html = formatHtml(report({ m: mod([issue({ severity: "error" }), issue({ severity: "warning" }), issue({ severity: "info" })]) }));

  test("has an 'All (N)' chip pressed by default, then one chip per severity with its real count, none pressed", () => {
    expect(html).toContain('data-filter="all" aria-pressed="true">All (3)</button>');
    for (const [sev, label, n] of [["critical", "Critical", 0], ["error", "Error", 1], ["warning", "Warning", 1], ["info", "Info", 1]] as const) {
      expect(html).toContain(`data-filter="${sev}" aria-pressed="false">${label} (${n})</button>`);
    }
  });

  test("has the search box, Expand all, Collapse all and 'Showing X of Y'; the toolbar is hidden without JavaScript", () => {
    expect(html).toContain('placeholder="Filter rule, file, or message..."');
    expect(html).toContain('id="expand-all">Expand all</button>');
    expect(html).toContain('id="collapse-all">Collapse all</button>');
    expect(html).toContain(">Showing 3 of 3</span>");
    expect(HTML_REPORT_CSS).toMatch(/\.toolbar\{display:none/);
    expect(HTML_REPORT_CSS).toMatch(/\.js \.toolbar\{display:flex\}/);
  });

  test("filter chips are light with coloured text; dark only when pressed", () => {
    expect(HTML_REPORT_CSS).toContain(`button.fchip[data-filter=error]{color:var(--on-error-container)}`);
    expect(HTML_REPORT_CSS).toContain("button.fchip[aria-pressed=true]{background:var(--primary);color:var(--on-primary)");
  });
});

describe("formatHtml modules", () => {
  test("a module is open and chipped BLOCKING only with error or critical issues; others get WARN, INFO or PASS", () => {
    const html = formatHtml(report({
      "crit-mod": mod([issue({ severity: "critical" })]),
      "err-mod": mod([issue({ severity: "error" })]),
      "warn-mod": mod([issue({ severity: "warning" })]),
      "info-mod": mod([issue({ severity: "info" })]),
      "empty-mod": mod([]),
    }));
    for (const name of ["crit-mod", "err-mod"]) {
      expect(moduleBlock(html, name)).toMatch(/^<details class="card module" open>/);
      expect(moduleBlock(html, name)).toContain('<span class="badge tone-error strong">Blocking</span>');
    }
    expect(moduleBlock(html, "warn-mod")).toMatch(/^<details class="card module">/);
    expect(moduleBlock(html, "warn-mod")).toContain('<span class="badge tone-warning">Warn</span>');
    expect(moduleBlock(html, "info-mod")).toContain('<span class="badge tone-info">Info</span>');
    expect(moduleBlock(html, "empty-mod")).toContain('<span class="badge tone-pass">Pass</span>');
    expect(moduleBlock(html, "empty-mod")).toContain('<span class="clean">No issues found</span>');
    expect(moduleBlock(html, "empty-mod")).toContain('<p class="empty">No issues found.</p>');
    expect(moduleBlock(html, "empty-mod")).toMatch(/^<details class="card module">/);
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

  test("module header shows plain counts for all four severities", () => {
    const html = formatHtml(report({ m: mod([issue({ severity: "error" }), issue({ severity: "error" }), issue({ severity: "info" })]) }));
    expect(html).toContain('<span class="mcounts"><span class="c-critical">0 Critical</span><span class="c-error on">2 Error</span><span class="c-warning">0 Warning</span><span class="c-info">1 Info</span></span>');
  });

  test("every finding row shows a badge, code, title, file:line, message and 'Fix:'; no module message line", () => {
    const html = formatHtml(report({
      m: mod([
        issue({ code: "ONE", severity: "warning", title: "T1", message: "Message one", recommendation: "Fix one", file: "src/a.ts", line: 12 }),
        issue({ code: "TWO", severity: "info", title: "T2", message: "Message two", file: "tsconfig.json" }),
        issue({ code: "THREE", severity: "error", title: "T3", message: "No location" }),
      ], { message: "Found 3 issue(s)" }),
    }));
    for (const text of ['badge tone-warning">Warn</span>', 'badge tone-error">Error</span>', 'badge tone-info">Info</span>', ">ONE</code>", "T1", "src/a.ts:12", "Message one", "<strong>Fix:</strong> Fix one", "tsconfig.json", "Message two", "No location", 'id="i-1"', 'id="i-3"']) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain("Found 3 issue(s)");
    expect(html).not.toContain("module-msg");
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
    expect(html).not.toContain("Fix:");
    expect(html).toContain("Showing 3 of 3");
  });
});

describe("zero-findings state", () => {
  const html = formatHtml(report({ "memory-guard": mod([]), "async-guard": mod([]), scan: scanModule(["success"], 0) }, { exitCode: 0 }));

  test("modules are a compact two-column grid of cards: name, PASS chip, 'No issues found'", () => {
    expect(html).toContain('<main class="zero-grid" aria-label="Audit modules">');
    expect(html).toContain('<div class="card zero-card"><span class="mhead"><span class="mname">memory-guard</span><span class="badge tone-pass">Pass</span></span><span class="mcounts"><span class="clean">No issues found</span></span></div>');
    expect(html.match(/class="card zero-card"/g)).toHaveLength(3);
    expect(HTML_REPORT_CSS).toContain(".zero-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))");
  });

  test("has no toolbar, no 'Modules' heading, no 'Showing 0 of 0' and no collapsible cards", () => {
    expect(html).not.toContain('class="card toolbar"');
    expect(html).not.toContain(">Modules<");
    expect(html).not.toContain("Showing 0 of 0");
    expect(html).not.toContain('<details class="card module"');
    expect(html).not.toContain('id="search"');
  });

  test("keeps the conditional PASS wording and the footer re-run command", () => {
    expect(html).toContain("Zero findings in 3 modules that ran.");
    expect(html).toContain("All files analysed &middot; All scanners succeeded".replace("&middot;", "·"));
    expect(html).toContain('<span class="ps">$ </span>npx -p @muraqib/core muraqib audit -p /proj -f html -o muraqib-report.html');
    const partial = formatHtml(report({ m: mod([]) }, { exitCode: 0, notAnalysed: { "dead-code-guard": { files: 2, extensions: { js: 2 } } } }));
    expect(partial).toContain("Some files were not analysed; see the notice");
    expect(partial).not.toContain("All files analysed");
  });

  test("the script still runs on a page without a toolbar (every lookup is guarded)", () => {
    expect(HTML_REPORT_SCRIPT).toContain("if (counter)");
    expect(HTML_REPORT_SCRIPT).toContain("if (search)");
    expect(HTML_REPORT_SCRIPT).toContain("if (expand)");
  });
});

describe("repeated findings are grouped", () => {
  const dups = (n: number, extra: Partial<IssueInput> = {}): Record<string, unknown>[] =>
    Array.from({ length: n }, (_, i) => issue({ code: "DUP_VERSION", severity: "info", title: "Duplicate package versions", message: `dup message ${i}`, file: `pkg-${i}/package.json`, line: i + 1, ...extra }));

  test("one row per code and severity with 'N× occurrences' and a table with every real location", () => {
    const n = GROUP_MIN + 4;
    const html = formatHtml(report({ m: mod([...dups(n), issue({ code: "DUP_VERSION", severity: "warning", message: "a warning" })]) }));
    expect(html.match(/<li class="row group"/g)).toHaveLength(1);
    expect(html).toContain(`<span class="occ">${n}&times; occurrences</span>`);
    expect(html).toContain(`Show ${n} example locations`);
    expect(html).toContain('<th scope="col">File &amp; Line</th>');
    for (let i = 0; i < n; i += 1) {
      expect(html).toContain(`pkg-${i}/package.json:${i + 1}`);
      expect(html).toContain(`dup message ${i}`);
      expect(html).toContain(`<td class="idx">${i + 1}</td>`);
    }
    expect(html).toContain("a warning"); // a different severity of the same code is its own row
    expect(html).toContain(`Showing ${n + 1} of ${n + 1}`);
  });

  test("a message and recommendation shared by all members are shown once; differing ones stay on each member", () => {
    const same = visible(formatHtml(report({ m: mod(dups(GROUP_MIN, { message: "same msg", recommendation: "same rec" })) })));
    expect(same.match(/same msg/g)).toHaveLength(1);
    expect(same.match(/same rec/g)).toHaveLength(1);
    expect(same).not.toContain('<th scope="col">Details</th>');
    const varied = formatHtml(report({ m: mod(Array.from({ length: GROUP_MIN }, (_, i) => issue({ code: "V", severity: "warning", title: `Title ${i}`, message: `Msg ${i}`, recommendation: `Rec ${i}`, file: `f${i}.ts` }))) }));
    expect(varied).toContain("Repeated finding (details differ)");
    expect(varied).toContain('<th scope="col">Details</th>');
    for (let i = 0; i < GROUP_MIN; i += 1) for (const text of [`Title ${i}`, `Msg ${i}`, `Rec ${i}`, `f${i}.ts`]) expect(varied).toContain(text);
  });

  test("members without a location show their title; fewer than GROUP_MIN stay separate rows", () => {
    const noLoc = formatHtml(report({ m: mod(Array.from({ length: GROUP_MIN }, (_, i) => issue({ code: "N", severity: "info", title: "Same title", message: `m${i}` }))) }));
    expect(noLoc).toContain(`Show ${GROUP_MIN} example locations`);
    expect(noLoc).toContain('<td class="mono">Same title</td>');
    const two = formatHtml(report({ m: mod(dups(GROUP_MIN - 1)) }));
    expect(two).not.toContain("example locations");
    expect(buildRows(buildModel(report({ m: mod(dups(GROUP_MIN)) })).modules[0]?.issues ?? [])).toHaveLength(1);
  });

  test("a group of more than FIRST_ROWS examples gets the 'Show next / Show all' footer; every example is still in the HTML", () => {
    const total = FIRST_ROWS + 32;
    const html = formatHtml(report({ m: mod(dups(total)) }));
    expect(html.match(/<tr class="issue"/g)).toHaveLength(total);
    expect(html).toContain('<tbody class="paged">');
    expect(html).toContain(`Showing rows 1&ndash;${FIRST_ROWS} of ${total} (${total - FIRST_ROWS} hidden to preserve page performance)`);
    expect(html).toContain(`data-more="next">Show next ${Math.min(PAGE_STEP, total - FIRST_ROWS)}</button>`);
    expect(html).toContain(`data-more="all">Show all ${total}</button>`);
    expect(html.match(/class="more-bar"/g)).toHaveLength(1);
  });

  test("a module with more than FIRST_ROWS rows has a hidden-until-JS 'more' bar; every row is still in the HTML and searchable", () => {
    const total = FIRST_ROWS + 15;
    const many = Array.from({ length: total }, (_, i) => issue({ code: `C_${i}`, severity: "warning", message: `unique needle ${i}`, file: `f${i}.ts` }));
    const html = formatHtml(report({ m: mod(many), small: mod([issue({ severity: "info" })]) }));
    expect(html.match(/<li class="row issue"/g)).toHaveLength(total + 1);
    for (let i = 0; i < total; i += 1) expect(html).toContain(`unique needle ${i}`);
    expect(html).toContain(`Showing rows 1&ndash;${FIRST_ROWS} of ${total}`);
    expect(html.match(/class="more-bar"/g)).toHaveLength(1);
    const lastRow = html.slice(html.indexOf(`data-search="c_${total - 1} `));
    expect(lastRow).toContain(`unique needle ${total - 1}`);
    // no row is hidden in the markup itself: pagination is applied by the script only
    expect(html).not.toMatch(/<li class="row issue"[^>]*hidden/);
    expect(html).not.toContain('class="beyond');
    expect(HTML_REPORT_CSS).toContain(".more-bar{display:none");
    expect(HTML_REPORT_CSS).toContain(".js .beyond{display:none!important}");
  });
});

describe("search, pagination and print", () => {
  test("rowMatches: 'all' or one severity (single select) plus the search text, for any row", () => {
    expect(rowMatches("error", "sec_sql src/a.ts boom", "all", "")).toBe(true);
    expect(rowMatches("error", "sec_sql src/a.ts boom", "error", "src/a.ts")).toBe(true);
    expect(rowMatches("error", "sec_sql src/a.ts boom", "all", "nope")).toBe(false);
    expect(rowMatches("info", "x", "error", "")).toBe(false);
    expect(rowMatches("info", "x", "info", "")).toBe(true);
  });

  test("pageLimit shows only the first page, but every match while filtering (so hidden rows are searchable)", () => {
    expect(pageLimit(100, FIRST_ROWS, false)).toBe(FIRST_ROWS);
    expect(pageLimit(5, FIRST_ROWS, false)).toBe(5);
    expect(pageLimit(100, FIRST_ROWS, true)).toBe(100);
    expect(pageLimit(100, Infinity, false)).toBe(100);
  });

  test("moreLabels follow the design footer wording and count what is left", () => {
    expect(moreLabels(542, 10, 50)).toEqual({ next: "Show next 50", all: "Show all 542", note: "Showing rows 1\u201310 of 542 (532 hidden to preserve page performance)" });
    expect(moreLabels(30, 10, 50).next).toBe("Show next 20");
    expect(moreLabels(30, 30, 50).next).toBe("Show next 0");
  });

  test("the shipped script embeds those same functions and they run standalone", () => {
    for (const name of ["rowMatches", "pageLimit", "moreLabels"]) expect(HTML_REPORT_SCRIPT).toContain(`function ${name}(`);
    const run = new Function(`${HTML_REPORT_SCRIPT.slice(0, HTML_REPORT_SCRIPT.indexOf("(function () {"))}; return [rowMatches("info", "abc", "info", "b"), pageLimit(9, 3, true), moreLabels(9, 3, 50).next];`);
    expect(run()).toEqual([true, 9, "Show next 6"]);
  });

  test("the script filters single-select, pages every list (modules and group tables) and uses addEventListener only", () => {
    expect(HTML_REPORT_SCRIPT).toContain('filter = chip.getAttribute("data-filter")');
    expect(HTML_REPORT_SCRIPT).toContain('all("#modules .paged")');
    expect(HTML_REPORT_SCRIPT).toContain("pageLimit(rows.length, p.limit, on)");
    expect(HTML_REPORT_SCRIPT.match(/\.onclick|\.onchange|\.oninput/g)).toBeNull();
  });

  test("print reveals every row: paging, filters and closed sections do not apply", () => {
    const print = HTML_REPORT_CSS.slice(HTML_REPORT_CSS.indexOf("@media print"));
    expect(print).toContain("ul.rows>li.beyond,ul.rows>li[hidden]{display:flex!important}");
    expect(print).toContain("tbody.paged>tr.beyond,tbody>tr[hidden]{display:table-row!important}");
    expect(print).toContain("details.module[hidden]{display:block!important}");
    expect(print).toContain("details::details-content{content-visibility:visible");
    expect(print).toMatch(/\.toolbar,\.js \.toolbar,\.more-bar,\.js \.more-bar\{display:none!important\}/);
    expect(HTML_REPORT_SCRIPT).toContain('addEventListener("beforeprint"');
    expect(HTML_REPORT_SCRIPT).toContain("setAll(true)");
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
    expect(html).not.toContain("alert(4)</script>");
    expect(html).not.toContain('"><img');
    expect(html).not.toContain('<a href="javascript');
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &quot;&gt;&lt;img src=x onerror=alert(2)&gt;");
    expect(html).toContain("&quot;&gt;&lt;img src=x onerror=alert(3)&gt;.ts:7");
    expect(html).toContain("&lt;c&amp;d&gt;");
  });

  test("escapes grouped members, blocking rows and the zero-state cards too", () => {
    const html = formatHtml(report({
      m: mod(Array.from({ length: GROUP_MIN }, (_, i) => issue({ code: "G", severity: "info", title: "<img src=x onerror=1>", message: `"><script>alert(${i})</script>`, file: `a"><b>${i}.ts` }))),
      "<zero>": mod([]),
      crit: mod([issue({ severity: "critical", title: "<svg onload=1>", file: "<x>.ts", recommendation: "<u>r</u>" })]),
    }));
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>0.ts");
    expect(html).not.toContain("<svg onload");
    expect(html).not.toContain("<u>r</u>");
    expect(html).toContain("a&quot;&gt;&lt;b&gt;0.ts");
    expect(html.match(/<script/g)).toHaveLength(1);
    const zero = formatHtml(report({ "<zero>": mod([]) }));
    expect(zero).not.toContain("<zero>");
    expect(zero).toContain("&lt;zero&gt;");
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

  test("has no external URL, font, image, stylesheet or script anywhere", () => {
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toMatch(/\/\/[a-z0-9.-]+\.[a-z]{2,}\//i);
    expect(html).not.toMatch(/<link\b|<img\b|<iframe\b|@import|url\(|@font-face|xmlns/i);
    expect([...html.matchAll(/\s(?:src|href)="([^"]*)"/g)]).toEqual([]);
    expect(html).not.toMatch(/<script[^>]*\ssrc=/i);
    expect(HTML_REPORT_SCRIPT).not.toMatch(/fetch\(|XMLHttpRequest|import\(|WebSocket/);
    expect(html).not.toMatch(/tailwind|cdn\./i);
  });

  test("uses only system fonts, an LTR English light theme and the design tokens as CSS custom properties", () => {
    expect(html).toContain("--font-sans:system-ui");
    expect(html).toContain("--font-mono:ui-monospace");
    for (const [name, value] of [["background", "#F8F9FA"], ["surface-lowest", "#FFFFFF"], ["surface-low", "#F1F3F5"], ["surface", "#E9ECEF"], ["surface-high", "#DEE2E6"], ["text", "#111827"], ["text-variant", "#4B5563"], ["outline", "#6B7280"], ["outline-variant", "#D1D5DB"], ["primary", "#0F172A"], ["critical", "#7F1D1D"], ["error", "#B91C1C"], ["warning", "#92400E"], ["info", "#1E40AF"], ["pass", "#166534"], ["pass-container", "#F0FDF4"]] as const) {
      expect(html).toContain(`--${name}:${value}`);
    }
    expect(html).toContain("--r-sm:2px;--r:4px;--r-md:6px;--r-lg:8px");
    expect(html).toContain("--g1:4px;--g2:8px;--g3:12px;--g4:16px;--g6:24px");
    expect(html).toContain("max-width:1120px");
    expect(html).toContain("font-variant-numeric:tabular-nums");
    expect(html).toContain("--t-display:700 40px/44px");
    expect(html).toContain("--t-label-sm:600 12px/16px");
    expect(html).toContain("--ease:100ms ease-out");
    expect(html).not.toMatch(/\bdir="rtl"|[\u0600-\u06FF]|dark-|prefers-color-scheme/);
    expect(html).toContain('<html lang="en">');
    expect(TOKENS.background).toBe("#F8F9FA");
  });

  test("uses native details/summary, a keyboard focus ring and one inline script with addEventListener", () => {
    expect(html).toContain("<details");
    expect(html).toContain("<summary>");
    expect(html).toContain(":focus-visible");
    expect(html.match(/<script>/g)).toHaveLength(1);
    expect(HTML_REPORT_SCRIPT).toContain("addEventListener");
    expect(html).toContain("@media print");
    expect(html).toContain("prefers-reduced-motion");
  });

  test("the footer shows the real reproduce command and does not claim unrecorded flags", () => {
    expect(html).toContain('<span class="ps">$ </span>npx -p @muraqib/core muraqib audit -p /proj -f html -o muraqib-report.html');
    expect(html).not.toMatch(/--format html|--out /);
    expect(html).not.toContain("--env build -f");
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
