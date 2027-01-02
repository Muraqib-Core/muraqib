import { describe, expect, it } from "vitest";
import { formatCsv, formatHtml, formatJson, formatReport, formatText } from "../../../src/cli/formatters.js";
import { formatMarkdown } from "../../../src/cli/scorecard-markdown.js";
import type { AuditReport } from "../../../src/cli/types.js";
import { formatPlanText } from "../../../src/agent-v2/format.js";
import type { AgentPlan } from "../../../src/agent-v2/types.js";
import { renderPrePushReport } from "../../../src/hooks/run.js";
import { escapeBlock, escapeControls, sanitizeForDisplay } from "../../../src/utils/safe-output.js";

const EVIL = "src/a\n::error::injected\x1b[31m\u202ex.ts";
const SHOWN = "src/a\\n::error::injected\\x1b[31m\\u202ex.ts";

/** Fails when any line of `text` would be read as a workflow command, or a raw control character got through. */
function expectSafe(text: string): void {
  expect(text).not.toMatch(/^\s*::/m);
  expect(text).not.toContain("\x1b[31mx");
  expect(text).not.toContain("\u202e");
}

const report: AuditReport = {
  timestamp: 0,
  projectRoot: "/p",
  summary: { total: 1, critical: 1, error: 0, warning: 0, info: 0 },
  modules: {
    "secret-guard": {
      module: "secret-guard",
      issues: [
        { severity: "critical", code: "SECRET", title: `Secret in ${EVIL}`, message: `Token at ${EVIL}`, location: { file: EVIL, line: 1 } },
      ],
    },
  },
};

describe("escapeControls", () => {
  it("shows control, separator and bidi override characters escaped", () => {
    expect(escapeControls("a\n\r\tb\x00\x1b\x7f\x9b\u2028\u2029\u202e\u2066")).toBe(
      "a\\n\\r\\tb\\x00\\x1b\\x7f\\x9b\\u2028\\u2029\\u202e\\u2066"
    );
  });

  it("leaves Arabic, ZWJ, direction marks and emoji sequences alone", () => {
    const text = "مراقب/ملف\u200cالإعدادات\u200f.ts 👨\u200d👩\u200d👧 é \\n";
    expect(escapeControls(text)).toBe(text);
  });

  it("defuses workflow commands at the start of a line and the ##[ form anywhere", () => {
    expect(escapeControls("  ::error::x/a.ts")).toBe("  \\::error::x/a.ts");
    expect(escapeControls("src/##[error]a.ts")).toBe("src/##\\[error]a.ts");
    expect(escapeControls("std::string")).toBe("std::string");
  });

  it("is idempotent", () => {
    expect(escapeControls(escapeControls(EVIL))).toBe(escapeControls(EVIL));
  });
});

describe("escapeBlock", () => {
  it("keeps newlines and tabs, escapes the rest and defuses commands", () => {
    expect(escapeBlock("a\r\n\tb\x1b\r::x\n  ::add-mask::y")).toBe("a\n\tb\\x1b\\r::x\n  \\::add-mask::y");
  });
});

describe("sanitizeForDisplay", () => {
  it("copies deeply, keeps multi-line fields multi-line and does not touch the original", () => {
    const value = { file: "a\nb", list: ["c\nd"], commandOutput: "1\n2", count: 3, when: new Date(0) };
    expect(sanitizeForDisplay(value)).toEqual({ file: "a\\nb", list: ["c\\nd"], commandOutput: "1\n2", count: 3, when: new Date(0) });
    expect(value.file).toBe("a\nb");
  });
});

describe("human-readable outputs", () => {
  it.each([
    ["text", (): string => formatText(report)],
    ["text --all", (): string => formatText(report, { all: true })],
    ["text --quiet", (): string => formatText(report, { quiet: true })],
    ["markdown", (): string => formatMarkdown(report)],
  ])("%s shows the file name escaped", (_name, render) => {
    const text = render();
    expectSafe(text);
    expect(text).toContain(SHOWN);
  });

  it("html and csv carry no raw control characters", () => {
    expectSafe(formatHtml(report));
    expectSafe(formatCsv(report));
  });

  it("json and sarif keep the exact path", () => {
    expect(JSON.parse(formatJson(report))).toEqual(report);
    expect(formatReport(report, "sarif")).toContain("\\n::error::injected");
  });

  it("agent plan text", () => {
    const plan: AgentPlan = {
      schemaVersion: "1.0",
      verdict: "fail",
      ok: true,
      projectRoot: "/p",
      summary: { total: 1, autoFixable: 0, manual: 1, byFixClass: { "floating-promise": 0, "deprecated-buffer": 0, "async-effect": 0, "hardcoded-secret": 0, "env-documentation": 0, "env-gitignore": 0, "config-engines": 0, "tsconfig-flag": 0, manual: 1 } },
      steps: [{ rank: 1, issueId: "1", module: "secret-guard", code: "SECRET", severity: "critical", title: `Secret in ${EVIL}`, file: EVIL, fixClass: "manual", autoFixable: false, reasons: [EVIL] }],
    };
    const text = formatPlanText(plan);
    expectSafe(text);
    expect(text).toContain(SHOWN);
  });

  it("pre-push hook lines", () => {
    const lines = renderPrePushReport({
      exitCode: 1,
      otherCount: 0,
      blocking: [{ severity: "critical", code: "SECRET", title: "Secret", message: EVIL, location: { file: EVIL }, tags: [] }],
    });
    expectSafe(lines.join("\n"));
    expect(lines.join("\n")).toContain(SHOWN);
  });
});
