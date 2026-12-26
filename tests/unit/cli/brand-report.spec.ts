import { describe, expect, test } from "vitest";
import { formatHtml } from "../../../src/cli/formatters.js";
import { brandBanner, severityBar } from "../../../src/cli/terminal-brand.js";
import type { AuditReport } from "../../../src/cli/types.js";
import { toAscii } from "../../../src/shared/ascii.js";

// eslint-disable-next-line no-control-regex
const plain = (text: string): string => text.replace(/\u001b\[[0-9;]*m/g, "");

const report = (exitCode: NonNullable<AuditReport["exitCode"]>, counts: Partial<AuditReport["summary"]> = {}, modules: AuditReport["modules"] = {}): AuditReport => ({
  timestamp: 0,
  projectRoot: "/p",
  exitCode,
  summary: { total: 0, critical: 0, error: 0, warning: 0, info: 0, ...counts },
  modules,
});

describe("terminal brand", () => {
  test("the banner names the product and keeps the mark readable in ASCII", () => {
    const banner = plain(brandBanner());
    expect(banner).toContain("muraqib");
    expect(toAscii(banner)).toContain("/ ### \\");
  });

  test("the bar keeps one column for a rare severity and is empty without findings", () => {
    const [bar, legend] = severityBar({ total: 1001, critical: 1, error: 0, warning: 1000, info: 0 }).map(plain);
    expect(bar).toHaveLength(41);
    expect(legend).toBe("1 critical   1000 warning");
    expect(severityBar({ total: 0, critical: 0, error: 0, warning: 0, info: 0 })).toEqual([]);
  });
});

describe("HTML verdict", () => {
  test.each([
    ["a clean project", report(0), "Passed", "No findings."],
    ["findings below the gate", report(0, { total: 2, warning: 2 }), "Passed", "none of them block"],
    ["serious findings", report(1, { total: 3, error: 1, warning: 2 }), "Failed", "1 of them critical or error"],
    ["a gate set below error", report(1, { total: 1, warning: 1 }), "Failed", "block the selected policy"],
    ["a scanner failure", report(3), "Incomplete", "could not finish"],
  ])("says so for %s", (_name, input, title, detail) => {
    const html = formatHtml(input);
    expect(html).toContain(`<b>${title}</b>`);
    expect(html).toContain(detail);
  });

  test("carries the logo and lists what to fix first, escaped, without info findings", () => {
    const issue = (severity: string, title: string) => ({ code: title, severity, title, message: "m", recommendation: "<fix>" });
    const html = formatHtml(report(1, { total: 2, error: 1, info: 1 }, { g: { status: "issues", issues: [issue("error", "Broken"), issue("info", "Note")] } }));
    const fixes = html.slice(html.indexOf('<ol class="fix">'), html.indexOf("</ol>"));
    expect(html).toContain("<header><svg");
    expect(fixes).toContain("Broken");
    expect(fixes).toContain("&lt;fix&gt;");
    expect(fixes).not.toContain("Note");
  });
});
