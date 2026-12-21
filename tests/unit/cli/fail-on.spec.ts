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

import { assertKnownArguments, expandInlineValues, parseArgs } from "../../../src/cli/args.js";
import { runCli } from "../../../src/cli/index.js";
import { EXIT_USAGE, UsageError } from "../../../src/shared/usage-error.js";

const moduleResult = (severities: string[], scan?: Record<string, unknown>): unknown => ({
  status: "issues",
  module: "m",
  message: "",
  timestamp: 0,
  duration: 0,
  issues: severities.map((severity, i) => ({ code: `m-${i}`, severity, title: "t", message: "m", tags: [] })),
  ...(scan ? { scan } : {}),
});

const unified = (...results: unknown[]): unknown => ({ success: true, results, findings: [], summary: {} });

/** Parses the way `runCli` does: inline `--flag=value` split first. */
const parse = (...args: string[]): ReturnType<typeof parseArgs> => parseArgs(expandInlineValues(args));

describe("parseArgs --fail-on", () => {
  test("is unset by default", () => {
    expect(parse().failOn).toBeUndefined();
  });

  test.each(["critical", "error", "warning", "info"] as const)("accepts '--fail-on %s'", (level) => {
    expect(parse("--fail-on", level).failOn).toBe(level);
  });

  test.each(["critical", "error", "warning", "info"] as const)("accepts '--fail-on=%s'", (level) => {
    expect(parse(`--fail-on=${level}`).failOn).toBe(level);
  });

  test("an invalid value is a usage error listing the valid ones", () => {
    expect(() => parse("--fail-on", "fatal")).toThrow(UsageError);
    expect(() => parse("--fail-on", "fatal")).toThrow("Expected one of: critical, error, warning, info.");
  });

  test("a near miss gets a 'Did you mean' hint", () => {
    expect(() => parse("--fail-on=warnin")).toThrow("Did you mean warning?");
    expect(() => parse("--fail-on=eror")).toThrow("Did you mean error?");
  });

  test("a missing value is a usage error", () => {
    expect(() => parse("--fail-on")).toThrow(UsageError);
  });

  test("a value is never read as a command or flag by the unknown-argument check", () => {
    expect(() => assertKnownArguments(expandInlineValues(["--fail-on=warning", "-p", "."]))).not.toThrow();
    expect(() => assertKnownArguments(["--fail-on", "warning"])).not.toThrow();
  });

  test("--fail-on-warning stays a switch and is kept next to --fail-on", () => {
    const options = parse("--fail-on", "critical", "--fail-on-warning");
    expect(options.failOnWarning).toBe(true);
    expect(options.failOn).toBe("critical");
  });
});

describe("runCli --fail-on", () => {
  let dir = "";
  let stderr: string[] = [];

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-fail-on-"));
    stderr = [];
    execute.mockReset();
    execute.mockResolvedValue(unified());
    vi.spyOn(console, "log").mockImplementation(() => undefined);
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

  test("the default is error: exactly the old behaviour", async () => {
    execute.mockResolvedValue(unified(moduleResult(["warning", "info"])));
    expect(await run()).toBe(0);
    expect(await run("--fail-on", "error")).toBe(0);
    execute.mockResolvedValue(unified(moduleResult(["error"])));
    expect(await run()).toBe(1);
    expect(await run("--fail-on=error")).toBe(1);
  });

  test("critical ignores error, warning and info", async () => {
    execute.mockResolvedValue(unified(moduleResult(["error", "warning", "info"])));
    expect(await run("--fail-on", "critical")).toBe(0);
    execute.mockResolvedValue(unified(moduleResult(["critical"])));
    expect(await run("--fail-on", "critical")).toBe(1);
  });

  test("warning fails on a warning but not on info", async () => {
    execute.mockResolvedValue(unified(moduleResult(["info"])));
    expect(await run("--fail-on=warning")).toBe(0);
    execute.mockResolvedValue(unified(moduleResult(["warning"])));
    expect(await run("--fail-on=warning")).toBe(1);
  });

  test("info fails on any finding and passes a clean project", async () => {
    expect(await run("--fail-on", "info")).toBe(0);
    execute.mockResolvedValue(unified(moduleResult(["info"])));
    expect(await run("--fail-on", "info")).toBe(1);
  });

  test("--fail-on-warning is a synonym of --fail-on warning", async () => {
    execute.mockResolvedValue(unified(moduleResult(["warning"])));
    expect(await run("--fail-on-warning")).toBe(1);
  });

  test("combined with --fail-on-warning the stricter level wins", async () => {
    execute.mockResolvedValue(unified(moduleResult(["warning"])));
    expect(await run("--fail-on", "critical", "--fail-on-warning")).toBe(1);
    execute.mockResolvedValue(unified(moduleResult(["info"])));
    expect(await run("--fail-on", "info", "--fail-on-warning")).toBe(1);
    expect(await run("--fail-on", "error", "--fail-on-warning")).toBe(0);
  });

  test("an invalid level exits 2 with the valid values and runs no audit", async () => {
    expect(await run("--fail-on", "fatal")).toBe(EXIT_USAGE);
    const text = stderr.join("\n");
    expect(text).toContain("Invalid --fail-on 'fatal'");
    expect(text).toContain("critical, error, warning, info");
    expect(execute).not.toHaveBeenCalled();
    expect(await run("--fail-on=warnin")).toBe(EXIT_USAGE);
    expect(stderr.join("\n")).toContain("Did you mean warning?");
  });

  test("a scanner crash (exit 3) beats any level", async () => {
    execute.mockResolvedValue(unified(moduleResult(["critical"], { exitCode: 3 })));
    for (const level of ["critical", "error", "warning", "info"]) {
      expect(await run("--fail-on", level)).toBe(3);
    }
  });

  test("scan flags still fail at the laxest level", async () => {
    execute.mockResolvedValue(unified(moduleResult([], { hasBlockingIssues: true, exitCode: 0 })));
    expect(await run("--fail-on", "critical")).toBe(1);
    execute.mockResolvedValue(unified(moduleResult([], { hasBlockingIssues: false, exitCode: 1 })));
    expect(await run("--fail-on", "critical")).toBe(1);
  });

  test("--fail-on with a workflow-runner flag exits 2 instead of being ignored", async () => {
    expect(await runCli(["--skip-env", "--fail-on", "critical"])).toBe(EXIT_USAGE);
    expect(await runCli(["--silent", "--fail-on=warning"])).toBe(EXIT_USAGE);
    expect(stderr.join("\n")).toContain("--fail-on does not apply to the workflow runner");
  });

  test("the agent command honours --fail-on", async () => {
    execute.mockResolvedValue(unified(moduleResult(["warning"])));
    expect(await runCli(["agent", "-p", dir, "--fail-on", "warning"])).toBe(1);
    expect(await runCli(["agent", "-p", dir, "--fail-on", "critical"])).toBe(0);
  });
});
