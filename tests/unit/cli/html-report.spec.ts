import { describe, expect, test } from "vitest";
import { formatHtml } from "../../../src/cli/formatters.js";
import { GROUP_THRESHOLD } from "../../../src/cli/html-report.js";
import { HTML_REPORT_PALETTE, HTML_REPORT_SCRIPT } from "../../../src/cli/html-report-assets.js";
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

const moduleBlock = (html: string, name: string): string => {
  const start = html.indexOf(`<span class="mname">${name}</span>`);
  return html.slice(html.lastIndexOf("<details", start), html.indexOf("</details></div>", start) + 10);
};

describe("formatHtml details", () => {
  test("lists every issue with file, line, message and recommendation", () => {
    const html = formatHtml(report({
      "a-guard": mod([
        issue({ code: "ONE", severity: "warning", title: "T1", message: "Message one", recommendation: "Fix one", file: "src/a.ts", line: 12 }),
        issue({ code: "TWO", severity: "info", title: "T2", message: "Message two", file: "tsconfig.json" }),
        issue({ code: "THREE", severity: "error", title: "T3", message: "No location" }),
      ]),
    }));
    expect(html).toContain("src/a.ts:12");
    expect(html).toContain("Message one");
    expect(html).toContain("Fix one");
    expect(html).toContain("<code>tsconfig.json</code>");
    expect(html).toContain("Message two");
    expect(html).toContain("No location");
    expect(html).toContain('id="i-1"');
    expect(html).toContain('id="i-3"');
    expect(html).toContain("showing 3 of 3");
  });

  test("header shows tool version, root, generated time and the exit code meaning", () => {
    const html = formatHtml(report({ m: mod([]) }, { exitCode: 3 }));
    expect(html).toContain("Muraqib Audit Report");
    expect(html).toMatch(/Tool version<\/dt><dd>\d+\.\d+\.\d+/);
    expect(html).toContain("<code>/proj</code>");
    expect(html).toContain("2026-12-17T10:00:00.000Z");
    expect(html).toContain("<strong>3</strong>");
    expect(html).toContain("scanner failed");
  });

  test("derives the exit code from the summary when the report has none", () => {
    expect(formatHtml(report({ m: mod([issue({ severity: "error" })]) }))).toContain("<strong>1</strong>");
    expect(formatHtml(report({ m: mod([issue({ severity: "warning" })]) }))).toContain("<strong>0</strong>");
  });

  test("score card reuses the scorecard: score, grade, domains and the critical cap", () => {
    const html = formatHtml(report({ "security-guard": mod([issue({ severity: "critical" })]) }));
    expect(html).toContain("75<small>/100</small>".replace("75", "59"));
    expect(html).toContain('class="grade grade-F"');
    expect(html).toContain("Score capped at 59");
    for (const label of ["Security", "Dependencies", "Code Quality"]) expect(html).toContain(`<h3>${label}</h3>`);
    expect(html).toContain("critical 1 · high 0");
  });

  test("zero issues: score 100 grade A, nothing blocks, no capped note", () => {
    const html = formatHtml(report({ clean: mod([]) }));
    expect(html).toContain("100<small>/100</small>");
    expect(html).toContain('class="grade grade-A"');
    expect(html).toContain("Nothing blocks the build.");
    expect(html).toContain("No issues found.");
    expect(html).toContain("showing 0 of 0");
    expect(html).not.toContain("Score capped");
    expect(html).not.toContain('class="blocking"');
  });

  test("a module is open only when it has error or critical issues", () => {
    const html = formatHtml(report({
      "crit-mod": mod([issue({ severity: "critical" })]),
      "err-mod": mod([issue({ severity: "error" })]),
      "warn-mod": mod([issue({ severity: "warning" })]),
      "info-mod": mod([issue({ severity: "info" })]),
      "empty-mod": mod([]),
    }));
    expect(moduleBlock(html, "crit-mod")).toMatch(/^<details class="module" open/);
    expect(moduleBlock(html, "err-mod")).toMatch(/^<details class="module" open/);
    for (const name of ["warn-mod", "info-mod", "empty-mod"]) {
      expect(moduleBlock(html, name)).toMatch(/^<details class="module" data-status/);
    }
  });

  test("module header shows name, status and per-severity counts, in report order", () => {
    const html = formatHtml(report({
      zeta: mod([issue({ severity: "error" }), issue({ severity: "error" }), issue({ severity: "info" })]),
      alpha: mod([]),
    }));
    expect(html.indexOf("zeta")).toBeLessThan(html.indexOf('<span class="mname">alpha'));
    expect(html).toContain("status: issues");
    expect(html).toContain("2 error");
    expect(html).toContain("1 info");
    expect(html).toContain("no issues");
  });

  test("blocking findings lists only critical and error, critical first, and explains policy exits", () => {
    const html = formatHtml(report({
      m: mod([
        issue({ code: "ERR_ONE", severity: "error", title: "E" }),
        issue({ code: "WARN_ONE", severity: "warning" }),
        issue({ code: "CRIT_ONE", severity: "critical", title: "C" }),
      ]),
    }));
    const block = html.slice(html.indexOf('id="blocking"'), html.indexOf("</section>", html.indexOf('id="blocking"')));
    expect(block).toContain("Blocking findings (2)");
    expect(block.indexOf("CRIT_ONE")).toBeLessThan(block.indexOf("ERR_ONE"));
    expect(block).not.toContain("WARN_ONE");
    expect(block).toContain('href="#i-3"');
    const policy = formatHtml(report({ m: mod([issue({ severity: "warning" })]) }, { exitCode: 1 }));
    expect(policy).toContain("comes from policy");
  });

  test("groups a repeated info code with a count and keeps every member", () => {
    const many = Array.from({ length: GROUP_THRESHOLD + 4 }, (_, n) => issue({ code: "DUP_VERSION", severity: "info", message: `dup message ${n}`, file: `pkg-${n}` }));
    const few = Array.from({ length: GROUP_THRESHOLD - 1 }, (_, n) => issue({ code: "FEW", severity: "info", message: `few ${n}` }));
    const html = formatHtml(report({ m: mod([...many, ...few, issue({ code: "DUP_VERSION", severity: "warning", message: "warn dup" })]) }));
    expect(html.match(/<details class="group">/g)).toHaveLength(1);
    expect(html).toContain(`&times; ${many.length}`);
    for (let n = 0; n < many.length; n += 1) expect(html).toContain(`dup message ${n}`);
    for (let n = 0; n < few.length; n += 1) expect(html).toContain(`few ${n}`);
    expect(html).toContain("warn dup");
    expect(html).toContain(`showing ${many.length + few.length + 1} of ${many.length + few.length + 1}`.replace("showing", "showing"));
  });

  test("renders the scan layer coverage and policy, escaped", () => {
    const html = formatHtml(report({
      scan: {
        ...mod([]),
        scan: {
          mode: "prod",
          exitCode: 0,
          hasBlockingIssues: false,
          scannerCoverage: [
            { scanner: "osv", status: "partial", scannedInputs: ["safe@1.0.0"], skippedInputs: ["unknown@^2"], diagnostics: ['Net <b>down</b> "x"'] },
            { scanner: "docker", status: "ok", scannedInputs: [], skippedInputs: [], diagnostics: [] },
          ],
        },
      },
    }));
    expect(html).toContain("Scanner Coverage");
    expect(html).toContain("<code>prod</code>");
    expect(html).toContain("safe@1.0.0");
    expect(html).toContain("unknown@^2");
    expect(html).toContain("Net &lt;b&gt;down&lt;/b&gt; &quot;x&quot;");
    expect(html).toContain("--env prod");
    expect(html).toContain("--osv");
    expect(formatHtml(report({ m: mod([]) }))).not.toContain("Scanner Coverage");
  });

  test("shows the not-analysed, skipped and ignored notices", () => {
    const html = formatHtml(report({ m: mod([]) }, {
      notAnalysed: { "dead-code-guard": { files: 12, extensions: { js: 12 } } },
      skipped: { files: 2, reasons: { tooLarge: 2 } },
      ignored: { issues: 5, files: 1 },
    }));
    expect(html).toContain("12 .js file(s) not analysed by dead-code-guard");
    expect(html).toContain("2 file(s) skipped");
    expect(html).toContain("5 issue(s) hidden by .muraqibignore");
    expect(formatHtml(report({ m: mod([]) }))).not.toContain("Not analysed");
  });

  test("footer gives the command and the regex limitation", () => {
    const html = formatHtml(report({ m: mod([]) }));
    expect(html).toContain("muraqib audit --project /proj --format html --output muraqib-report.html");
    expect(html).toContain("regex-based");
    expect(html).toContain("estimate");
  });

  test("skips non-audit modules and unreadable issues, and tolerates odd shapes", () => {
    const html = formatHtml(report({
      "ai-advisory": { advisory: "hello" },
      text: "nope",
      odd: { issues: ["x", null, {}, { severity: "weird", title: "Odd one" }, { message: "only message" }] },
      noStatus: { issues: [{ code: "C", severity: "info", title: "T", message: "M", recommendation: "" }] },
    }, { summary: { total: 0, critical: 0, error: 0, warning: 0, info: 0 }, timestamp: Number.NaN }));
    expect(html).not.toContain("hello");
    expect(html).not.toContain('mname">ai-advisory');
    expect(html).toContain("Odd one");
    expect(html).toContain("only message");
    expect(html).toContain("<dd><time datetime=\"unknown\">unknown</time></dd>");
    expect(html).toContain("status: issues");
    expect(html).not.toContain("Recommendation:");
    expect(html).toContain("showing 3 of 3");
  });
});

describe("formatHtml escaping", () => {
  const XSS_MESSAGE = '<script>alert(1)</script> "><img src=x onerror=alert(2)>';
  const XSS_FILE = '"><img src=x onerror=alert(3)>.ts';

  test("escapes project strings in content, attributes and the search index", () => {
    const html = formatHtml(report({
      "<evil-mod>": mod([
        issue({ code: "<C&D>", severity: "error", title: "<b>t</b>", message: XSS_MESSAGE, file: XSS_FILE, line: 7, recommendation: '<a href="javascript:1">r</a>' }),
      ], { message: "<i>module msg</i>", status: '"><x>' }),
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
    expect(html).toContain('data-search="');
    expect(html).toContain("&lt;c&amp;d&gt;");
  });

  test("every double quote inside a data-search attribute is escaped", () => {
    const html = formatHtml(report({ m: mod([issue({ severity: "info", message: 'a" onmouseover="x', file: 'f" b="c' })]) }));
    for (const attr of html.match(/data-search="[^"]*"/g) ?? []) expect(attr).not.toContain("onmouseover=\"");
    expect(html).toContain("a&quot; onmouseover=&quot;x");
    const markup = html.replace(/<script>[\s\S]*<\/script>/, "").replace(/="[^"]*"/g, '=""');
    expect(markup).not.toMatch(/<[^>]*\son[a-z]+=/);
  });
});

describe("formatHtml is self-contained and accessible", () => {
  const html = formatHtml(report({ m: mod([issue({ severity: "error" })]) }));

  test("uses no network resources", () => {
    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/<img\b/i);
    expect(html).not.toMatch(/@import|url\(/i);
    expect(html).not.toMatch(/\s(src|href)="https?:/i);
    expect(HTML_REPORT_SCRIPT).not.toMatch(/fetch\(|XMLHttpRequest|import\(/);
  });

  test("uses native details/summary, an inline script with addEventListener and no inline handlers", () => {
    expect(html).toContain("<details");
    expect(html).toContain("<summary>");
    expect(html.replace(/<script>[\s\S]*<\/script>/, "").replace(/="[^"]*"/g, '=""')).not.toMatch(/<[^>]*\son[a-z]+=/i);
    expect(HTML_REPORT_SCRIPT).toContain("addEventListener");
    expect(html).toContain("@media print");
    expect(html).toContain(":focus-visible");
    expect(html).toContain('class="badge badge-error">error</span>');
  });

  test("every text/background colour pair has a contrast ratio of at least 4.5", () => {
    const luminance = (hex: string): number => {
      const channel = (offset: number): number => {
        const v = parseInt(hex.slice(offset, offset + 2), 16) / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
    };
    for (const [name, { fg, bg }] of Object.entries(HTML_REPORT_PALETTE)) {
      const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
      expect(((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05), name).toBeGreaterThanOrEqual(4.5);
    }
  });
});
