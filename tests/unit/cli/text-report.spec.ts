import { describe, expect, test } from "vitest";
import { formatCsv, formatHtml, formatJson, formatText } from "../../../src/cli/formatters.js";
import { toAscii } from "../../../src/shared/ascii.js";
import { DEFAULT_MAX_LINES, canonicalCycle, collectFindings, groupByRule } from "../../../src/cli/text-report.js";
import type { AuditReport } from "../../../src/cli/types.js";

const FOOTER_MARKER = "═══════════════════════════════════════════════";
const SEVERITIES = ["critical", "error", "warning", "info"] as const;

function report(modules: Record<string, unknown>, summary = { total: 0, critical: 0, error: 0, warning: 0, info: 0 }): AuditReport {
  return { timestamp: 0, projectRoot: "/p", summary, modules } as unknown as AuditReport;
}

/** 500 findings over 25 rules in 5 modules: every severity, many files, one rule with 374 info findings' worth of repeats. */
function syntheticReport(): AuditReport {
  const modules: Record<string, { status: string; issues: unknown[] }> = {};
  const counts = { critical: 0, error: 0, warning: 0, info: 0 };
  Array.from({ length: 500 }, (_, i) => i).forEach((i) => {
    const rule = i % 25;
    const severity = SEVERITIES[rule % 4] ?? "info";
    const module = `guard-${rule % 5}`;
    counts[severity] += 1;
    (modules[module] ??= { status: "issues", issues: [] }).issues.push({
      code: `RULE_${String(rule).padStart(2, "0")}`,
      severity,
      title: `Rule ${rule} problem`,
      message: `Problem ${i}`,
      recommendation: `Fix rule ${rule}`,
      location: { file: `src/dir${i % 40}/file${i}.ts`, line: (i % 90) + 1 },
      tags: [],
    });
  });
  return report(modules, { total: 500, ...counts });
}

/** The report without the two lines that depend on the machine (path and local time). */
function stable(text: string): string {
  return text.split("\n").filter((line) => !line.includes("Generated:")).join("\n");
}

function linesBeforeFooter(text: string): number {
  return text.split("\n").indexOf(FOOTER_MARKER);
}

describe("the default text report on a large result", () => {
  const big = syntheticReport();
  const text = formatText(big);

  test("stays within the line budget before the footer", () => {
    expect(linesBeforeFooter(text)).toBeGreaterThan(0);
    expect(linesBeforeFooter(text)).toBeLessThanOrEqual(DEFAULT_MAX_LINES);
    expect(DEFAULT_MAX_LINES).toBe(60);
  });

  test("matches the snapshot", () => {
    expect(stable(text)).toMatchSnapshot();
  });

  test("starts with the Fix first block: the worst rules first, five of them, each with a place and an action", () => {
    const lines = text.split("\n");
    const start = lines.indexOf("🔧 Fix first");
    expect(start).toBeGreaterThan(0);
    const entries = lines.slice(start + 2, start + 17); // title, action and other locations per entry
    expect(entries.filter((line) => /^ {2}\d\. /.test(line))).toHaveLength(5);
    expect(entries[0]).toMatch(/^ {2}1\. 🔴 \[critical\] Rule \d+ problem - src\/dir\d+\/file\d+\.ts:\d+ \(\+\d+ like it\)$/);
    expect(entries[1]).toBe(`     → Fix rule ${entries[0]?.match(/Rule (\d+)/)?.[1] ?? ""}`);
    expect(entries.filter((line) => line.includes("[critical]")).length).toBeGreaterThan(0);
  });

  test("shows counts, three locations and +N more for every rule, and says what the budget cut", () => {
    expect(text).toMatch(/\[critical\] Rule 0 problem - src\/.+ \(\+19 like it\)\n {5}→ Fix rule 0\n {5}also: src\/.+, src\/.+ {2}\+17 more \(use --all\)/);
    expect(text).toMatch(/\[critical\] Rule 20 problem x20\n {5}src\/.+, src\/.+, src\/.+ {2}\+17 more \(use --all\)/);
    expect(text).toMatch(/\+\d+ more rule\(s\), \d+ finding\(s\) \(.+\); --all lists everything, --max-lines <n> raises the limit/);
  });

  test("lists each rule once, and keeps the severity key for --all", () => {
    for (let rule = 0; rule < 25; rule += 1) expect(text.match(new RegExp(`Rule ${rule} problem`, "g"))?.length ?? 0).toBeLessThanOrEqual(1);
    expect(text).toContain("🔍 Other findings");
    expect(text).not.toContain("Severity key");
    expect(text).toContain("--all shows every message, recommendation and the severity key.");
    const all = formatText(big, { all: true });
    expect(all).toContain("Severity key");
    expect(all).not.toContain("--all shows every message");
    expect(formatText(report({}))).not.toContain("--all shows every message");
  });

  test("--all lifts every limit and lists each of the 500 findings", () => {
    const all = formatText(big, { all: true });
    expect(all.split("\n").length).toBeGreaterThan(500);
    for (let i = 0; i < 500; i += 25) expect(all).toContain(`Problem ${i}`);
    expect(all).not.toContain("more rule(s)");
  });

  test("--max-lines moves the budget", () => {
    const small = formatText(big, { maxLines: 30 });
    const large = formatText(big, { maxLines: 120 });
    expect(linesBeforeFooter(small)).toBeLessThanOrEqual(30);
    expect(linesBeforeFooter(large)).toBeLessThanOrEqual(120);
    expect(linesBeforeFooter(large)).toBeGreaterThan(linesBeforeFooter(text));
    expect(linesBeforeFooter(formatText(big, { maxLines: 10 }))).toBeLessThanOrEqual(40);
  });

  test("the other formats keep every finding", () => {
    const parsed = JSON.parse(formatJson(big)) as { modules: Record<string, { issues: unknown[] }> };
    expect(Object.values(parsed.modules).reduce((sum, m) => sum + m.issues.length, 0)).toBe(500);
    expect(formatCsv(big)).toContain("Summary,Critical,");
    expect(formatHtml(big)).toContain("guard-0");
  });
});

describe("--quiet", () => {
  test("lists only critical and error findings and ends with one summary line", () => {
    const big = syntheticReport();
    const text = formatText(big, { quiet: true });
    const lines = text.split("\n");
    expect(text).toContain("[critical]");
    expect(text).toContain("[error]");
    expect(text).not.toContain("[warning]");
    expect(text).not.toContain("[info]");
    expect(lines[lines.length - 1]).toBe("Muraqib: 500 finding(s): 140 critical, 120 error, 120 warning, 120 info (--quiet lists critical and error only)");
    expect(text).not.toContain("Severity key");
    expect(lines.length).toBeLessThanOrEqual(DEFAULT_MAX_LINES);
  });

  test("a clean report is only the summary line", () => {
    expect(formatText(report({}), { quiet: true })).toBe("Muraqib: 0 finding(s): 0 critical, 0 error, 0 warning, 0 info (--quiet lists critical and error only)");
  });

  test("--all lifts the line limit of quiet mode", () => {
    const text = formatText(syntheticReport(), { quiet: true, all: true });
    expect(text.split("\n").length).toBeGreaterThan(DEFAULT_MAX_LINES);
    expect(text).toContain("Problem 0");
  });

  test("quiet mode counts what it left out when the budget is small", () => {
    expect(formatText(syntheticReport(), { quiet: true, maxLines: 12 })).toMatch(/\+\d+ more rule\(s\) not listed/);
  });
});

describe("one cause, one finding", () => {
  const cycle = (chain: string[], file: string): unknown => ({
    code: "DEPENDENCY_CIRCULAR",
    severity: "error",
    title: "Circular dependency",
    message: `Circular dependency detected: ${chain.join(" → ")}`,
    recommendation: "Extract the shared code into a separate module",
    location: { file },
  });
  const cyclic = report({
    "dependency-guard": {
      status: "issues",
      issues: [
        cycle(["src/a.ts", "src/b.ts", "src/c.ts", "src/a.ts"], "src/a.ts"),
        cycle(["src/b.ts", "src/c.ts", "src/a.ts", "src/b.ts"], "src/b.ts"),
        cycle(["src/c.ts", "src/a.ts", "src/b.ts", "src/c.ts"], "src/c.ts"),
        cycle(["src/x.ts", "src/y.ts", "src/x.ts"], "src/x.ts"),
      ],
    },
  });

  test("a cycle seen from each of its files is listed once, as the cycle", () => {
    const text = formatText(cyclic);
    expect(text.match(/src\/a\.ts → src\/b\.ts → src\/c\.ts → src\/a\.ts/g)).toHaveLength(1);
    expect(text).not.toContain("src/b.ts → src/c.ts → src/a.ts → src/b.ts");
    expect(text).toContain("(+1 like it)");
    expect(text).toContain("2 duplicate finding(s) merged in this view (json keeps them all)");
    expect(collectFindings(cyclic.modules)).toMatchObject({ merged: 2 });
  });

  test("JSON keeps all four findings", () => {
    const parsed = JSON.parse(formatJson(cyclic)) as { modules: { "dependency-guard": { issues: unknown[] } } };
    expect(parsed.modules["dependency-guard"].issues).toHaveLength(4);
  });

  test("canonicalCycle rotates to the smallest file and ignores messages that are not a cycle", () => {
    expect(canonicalCycle("Circular dependency detected: b → c → a → b")).toEqual(["a", "b", "c"]);
    expect(canonicalCycle("something else")).toBeUndefined();
    expect(canonicalCycle("x: a →  → a")).toBeUndefined();
  });

  test("a long cycle is shortened", () => {
    const files = Array.from({ length: 8 }, (_, i) => `f${i}.ts`);
    const text = formatText(report({ g: { issues: [cycle([...files, "f0.ts"], "f0.ts")] } }));
    expect(text).toContain("f0.ts → f1.ts → f2.ts → f3.ts ... +4 files → f0.ts");
  });

  const placed = (message: string): unknown => ({ code: "SEC_X", severity: "warning", title: "Same cause", message, location: { file: "a.ts", line: 4 } });

  test("the same rule at the same place from two guards is merged; inside one guard it is not", () => {
    const twoGuards = report({ one: { issues: [placed("first")] }, two: { issues: [placed("second")] } });
    expect(collectFindings(twoGuards.modules)).toMatchObject({ merged: 1 });
    expect(collectFindings(twoGuards.modules).findings[0]?.module).toBe("one");
    const oneGuard = report({ one: { issues: [placed("first"), placed("second")] } });
    expect(collectFindings(oneGuard.modules)).toMatchObject({ merged: 0 });
    expect(formatText(twoGuards)).not.toContain("duplicate finding(s) merged x");
  });
});

describe("ranking", () => {
  const f = (extra: Record<string, unknown>): unknown => ({ code: "R", severity: "warning", title: "T", message: "m", ...extra });

  test("severity first, then confidence, then production code over tests", () => {
    const groups = groupByRule(
      collectFindings({
        m: {
          issues: [
            f({ code: "A", severity: "warning" }),
            f({ code: "B", severity: "error", confidence: "advisory" }),
            f({ code: "C", severity: "error", confidence: "confirmed", location: { file: "tests/x.spec.ts" } }),
            f({ code: "D", severity: "error", confidence: "confirmed", location: { file: "src/x.ts" } }),
            f({ code: "E", severity: "critical" }),
          ],
        },
      }).findings
    );
    expect(groups.map((g) => g.key.split("|")[0])).toEqual(["E", "D", "C", "B", "A"]);
  });

  test("the finding of a rule shown first is its worst one", () => {
    const [group] = groupByRule(collectFindings({ m: { issues: [f({ location: { file: "tests/a.spec.ts", line: 1 } }), f({ location: { file: "src/a.ts", line: 2 } })] } }).findings);
    expect(group?.top.file).toBe("src/a.ts");
  });

  test("a report with only info has no Fix first block, and findings without a place still list", () => {
    const text = formatText(report({ m: { issues: [f({ severity: "info" })] } }));
    expect(text).not.toContain("Fix first");
    expect(text).toContain("[info] T");
  });

  test("a rule with several findings and no location prints no location line", () => {
    const text = formatText(report({ m: { issues: [f({}), f({ message: "two" })] } }));
    expect(text).toContain("[warning] T (+1 like it)\n     → m\n");
    expect(text).not.toContain("also:");
  });

  test("a finding without a location shows its message after the title", () => {
    const text = formatText(report({ m: { issues: [f({ recommendation: "do it" }), f({ code: "I", severity: "info", title: "N", message: "where it is" })] } }));
    expect(text).toContain("[warning] T: m\n     → do it");
    expect(text).toContain("[info] N: where it is");
  });

  test("a title that already names the file is not followed by it again", () => {
    const text = formatText(report({ m: { issues: [f({ title: "Issue: a.json", location: { file: "a.json" } })] } }));
    expect(text).toContain("[warning] Issue: a.json\n");
  });

  test("skipped-check notes and malformed issues are not findings", () => {
    const { findings } = collectFindings({ m: { issues: [f({ code: "CHECK_SKIPPED" }), "x", { severity: 1 }, f({ severity: "info" })] }, n: "text" });
    expect(findings).toHaveLength(1);
  });
});

describe("MURAQIB_ASCII", () => {
  test("the new layout turns into plain ASCII without changing its line count", () => {
    const text = formatText(syntheticReport());
    const ascii = toAscii(text);
    expect(ascii.split("\n")).toHaveLength(text.split("\n").length);
    expect(ascii).toMatch(/^[\x20-\x7e\n]*$/);
    expect(ascii).toContain("Fix first");
    expect(ascii).toContain("(critical)");
    expect(ascii).toContain("-> Fix rule");
  });

  test("--all and --quiet are ASCII too", () => {
    expect(toAscii(formatText(syntheticReport(), { all: true }))).toMatch(/^[\x20-\x7e\n]*$/);
    expect(toAscii(formatText(syntheticReport(), { quiet: true }))).toMatch(/^[\x20-\x7e\n]*$/);
  });
});
