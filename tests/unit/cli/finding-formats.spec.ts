import { describe, expect, test } from "vitest";
import { formatCsv, formatHtml } from "../../../src/cli/formatters.js";
import type { AuditReport } from "../../../src/cli/types.js";

const report = {
  timestamp: 0,
  projectRoot: "/proj",
  exitCode: 1,
  summary: { total: 1, critical: 1, error: 0, warning: 0, info: 0 },
  modules: {
    clean: { status: "ok", issues: [] },
    dirty: {
      status: "issues",
      issues: [{ code: "C", severity: "critical", title: "t", message: '=cmd() "x" <script>', location: { file: "a.ts", line: 3 } }],
    },
  },
} as unknown as AuditReport;

describe("findings in HTML and CSV", () => {
  test("HTML lists each finding escaped and colours only the modules that have findings", () => {
    const html = formatHtml(report);
    expect(html).toContain("a.ts:3");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain('<div class="module-item ok">\n            <strong>clean</strong>');
    expect(html).toContain('<div class="module-item issues">\n            <strong>dirty</strong>');
  });

  test("CSV adds one row per finding and disarms spreadsheet formulas", () => {
    expect(formatCsv(report).split("\n").slice(-2)).toEqual([
      "Module,Severity,Code,File,Line,Message,Recommendation",
      `"dirty","critical","C","a.ts","3","'=cmd() ""x"" <script>",""`,
    ]);
  });
});
