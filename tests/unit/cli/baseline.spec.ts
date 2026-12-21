import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));

vi.mock("../../../src/core/orchestrator.js", () => ({
  AuditOrchestrator: vi.fn(function () {
    return { execute };
  }),
}));
vi.mock("../../../src/core/audit-context.js", () => ({ buildAuditContext: vi.fn(() => ({})) }));

import { expandInlineValues, parseArgs } from "../../../src/cli/args.js";
import { runCli } from "../../../src/cli/index.js";
import { EXIT_USAGE, UsageError } from "../../../src/shared/usage-error.js";

interface FakeIssue {
  code: string;
  severity: string;
  file: string;
  line: number;
}

const unified = (issues: FakeIssue[], scan?: Record<string, unknown>): unknown => ({
  success: true,
  findings: [],
  summary: {},
  results: [
    {
      status: "issues",
      module: "secret-guard",
      message: "",
      timestamp: 0,
      duration: 0,
      issues: issues.map((i) => ({ code: i.code, severity: i.severity, title: "t", message: `problem ${i.code}`, tags: [], location: { file: i.file, line: i.line } })),
      ...(scan ? { scan } : {}),
    },
  ],
});

const known: FakeIssue = { code: "OLD", severity: "error", file: "src/a.ts", line: 10 };
const fresh: FakeIssue = { code: "NEW", severity: "error", file: "src/b.ts", line: 3 };

describe("parseArgs --baseline / --update-baseline", () => {
  const parse = (...args: string[]): ReturnType<typeof parseArgs> => parseArgs(expandInlineValues(args));

  test("are unset by default", () => {
    const options = parse();
    expect(options.baseline).toBeUndefined();
    expect(options.updateBaseline).toBeUndefined();
  });

  test("--baseline takes a value, also as --baseline=file", () => {
    expect(parse("--baseline", "b.json").baseline).toBe("b.json");
    expect(parse("--baseline=b.json").baseline).toBe("b.json");
  });

  test("--update-baseline and --prune are switches", () => {
    expect(parse("--update-baseline").updateBaseline).toBe(true);
    expect(parse("--baseline", "b.json", "--prune").pruneBaseline).toBe(true);
  });

  test("--prune needs --baseline and cannot be combined with --update-baseline", () => {
    expect(() => parse("--prune")).toThrow(UsageError);
    expect(() => parse("--prune")).toThrow("needs --baseline");
    expect(() => parse("--baseline", "b.json", "--prune", "--update-baseline")).toThrow("Use one of them");
  });
});

describe("runCli baseline", () => {
  let dir = "";
  let stderr: string[] = [];
  let stdout: string[] = [];

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-baseline-cli-"));
    stderr = [];
    stdout = [];
    execute.mockReset();
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => {
      stdout.push(a.join(" "));
    });
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => {
      stderr.push(a.join(" "));
    });
    process.exitCode = undefined;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const run = (...args: string[]): Promise<number> => runCli(["-p", dir, "--no-interactive", "--json", ...args]);
  const baselineFile = (): string => path.join(dir, ".muraqib-baseline.json");

  test("--update-baseline records today's findings, passes, and writes to the default file", async () => {
    execute.mockResolvedValue(unified([known]));
    expect(await run()).toBe(1);
    expect(await run("--update-baseline")).toBe(0);
    expect(fs.existsSync(baselineFile())).toBe(true);
    expect(stderr.join("\n")).toContain("Baseline written");
    const report = JSON.parse(stdout.at(-1) ?? "{}") as { baselined?: { updated: boolean; issues: number } };
    expect(report.baselined).toEqual({ issues: 1, resolved: 0, updated: true });
  });

  test("--baseline fails only on a new finding", async () => {
    execute.mockResolvedValue(unified([known]));
    await run("--update-baseline");
    expect(await run("--baseline", ".muraqib-baseline.json")).toBe(0);

    execute.mockResolvedValue(unified([{ ...known, line: 99 }]));
    expect(await run("--baseline", ".muraqib-baseline.json")).toBe(0);

    execute.mockResolvedValue(unified([known, fresh]));
    expect(await run("--baseline", ".muraqib-baseline.json")).toBe(1);
  });

  test("the report says how many findings the baseline hid and how many are gone", async () => {
    execute.mockResolvedValue(unified([known, fresh]));
    await run("--update-baseline");
    execute.mockResolvedValue(unified([known]));
    await run("--baseline", ".muraqib-baseline.json");
    const report = JSON.parse(stdout.at(-1) ?? "{}") as { baselined?: unknown; summary: { total: number } };
    expect(report.baselined).toEqual({ issues: 1, resolved: 1, updated: false });
    expect(report.summary.total).toBe(0);
  });

  test("the text report prints the baseline line", async () => {
    execute.mockResolvedValue(unified([known]));
    await run("--update-baseline");
    stdout = [];
    await runCli(["-p", dir, "--no-interactive", "--baseline", ".muraqib-baseline.json"]);
    expect(stdout.join("\n")).toContain("1 finding(s) hidden by the baseline");
  });

  test("a missing baseline file is an error, not a silent pass", async () => {
    execute.mockResolvedValue(unified([known]));
    expect(await run("--baseline", "missing.json")).toBe(1);
    expect(stderr.join("\n")).toContain("Baseline file not found");
  });

  test("--update-baseline with --baseline writes to the named file", async () => {
    execute.mockResolvedValue(unified([known]));
    expect(await run("--baseline", "ci/base.json", "--update-baseline")).toBe(0);
    expect(fs.existsSync(path.join(dir, "ci", "base.json"))).toBe(true);
    expect(fs.existsSync(baselineFile())).toBe(false);
  });

  test("a scanner crash (exit 3) is not hidden by the baseline", async () => {
    execute.mockResolvedValue(unified([known], { exitCode: 3 }));
    expect(await run("--update-baseline")).toBe(3);
  });

  test("the report shows the baseline was used even when it hid nothing", async () => {
    execute.mockResolvedValue(unified([known]));
    await run("--update-baseline");
    execute.mockResolvedValue(unified([fresh]));
    expect(await run("--baseline", ".muraqib-baseline.json")).toBe(1);
    const report = JSON.parse(stdout.at(-1) ?? "{}") as { baselined?: unknown };
    expect(report.baselined).toEqual({ issues: 0, resolved: 1, updated: false });
  });

  test("--prune removes findings that no longer occur, adds nothing, and still fails on a new finding", async () => {
    execute.mockResolvedValue(unified([known, { ...fresh, code: "GONE" }]));
    await run("--update-baseline");
    execute.mockResolvedValue(unified([known, fresh]));
    expect(await run("--baseline", ".muraqib-baseline.json", "--prune")).toBe(1);
    const saved = JSON.parse(fs.readFileSync(baselineFile(), "utf8")) as { entries: { code: string }[] };
    expect(saved.entries.map((entry) => entry.code)).toEqual(["OLD"]);
    const report = JSON.parse(stdout.at(-1) ?? "{}") as { baselined?: { pruned?: number } };
    expect(report.baselined?.pruned).toBe(1);
    expect(stderr.join("\n")).toContain("Baseline pruned: 1 finding(s)");
  });

  test("--prune does not rewrite the file when nothing is gone", async () => {
    execute.mockResolvedValue(unified([known]));
    await run("--update-baseline");
    const before = fs.statSync(baselineFile()).mtimeMs;
    fs.utimesSync(baselineFile(), new Date(0), new Date(0));
    expect(await run("--baseline", ".muraqib-baseline.json", "--prune")).toBe(0);
    expect(fs.statSync(baselineFile()).mtimeMs).toBeLessThan(before);
    expect(stderr.join("\n")).not.toContain("Baseline pruned");
  });

  test("scan-layer findings are accepted too, so a baselined blocking finding no longer exits 1", async () => {
    const blocking = unified([known], { mode: "build", exitCode: 1, hasBlockingIssues: true }) as { results: { issues: Record<string, unknown>[] }[] };
    blocking.results[0]?.issues.forEach((i) => { i["level"] = "high"; });
    execute.mockResolvedValue(blocking);
    expect(await run()).toBe(1);
    expect(await run("--update-baseline")).toBe(0);
    expect(await run("--baseline", ".muraqib-baseline.json")).toBe(0);
  });

  test("SARIF marks the findings left after a baseline as new", async () => {
    execute.mockResolvedValue(unified([known]));
    await run("--update-baseline");
    execute.mockResolvedValue(unified([known, fresh]));
    await runCli(["-p", dir, "--no-interactive", "--format", "sarif", "--baseline", ".muraqib-baseline.json"]);
    const sarif = JSON.parse(stdout.at(-1) ?? "{}") as { runs: { results: { baselineState?: string; ruleId: string }[]; properties?: unknown }[] };
    expect(sarif.runs[0]?.results.map((r) => [r.ruleId, r.baselineState])).toEqual([["NEW", "new"]]);
    expect(sarif.runs[0]?.properties).toEqual({ baseline: { hidden: 1, resolved: 0 } });
  });

  test("SARIF without a baseline has no baselineState", async () => {
    execute.mockResolvedValue(unified([known]));
    await runCli(["-p", dir, "--no-interactive", "--format", "sarif"]);
    const sarif = JSON.parse(stdout.at(-1) ?? "{}") as { runs: { results: Record<string, unknown>[] }[] };
    expect(sarif.runs[0]?.results[0]).not.toHaveProperty("baselineState");
  });

  test("the flags are refused for commands that do not support them", async () => {
    expect(await runCli(["agent", "-p", dir, "--baseline", "b.json"])).toBe(EXIT_USAGE);
    expect(stderr.join("\n")).toContain("only apply to 'muraqib audit'");
    expect(await runCli(["agent", "-p", dir, "--update-baseline"])).toBe(EXIT_USAGE);
  });
});
