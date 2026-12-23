/**
 * Golden-file tests for `examples/demo-app`, the deterministic audit target used for demos.
 * The audit is run through the real CLI entry point with the demo folder as the working directory;
 * volatile fields (timestamps, durations, memory sizes, paths) are removed before comparing.
 * If a seeded flaw changes, update the files in `tests/golden/demo-app/` in the same commit.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import v8 from "node:v8";
import { afterEach, describe, expect, test, vi } from "vitest";
import { runRunCli, type RunIo } from "../../../src/agent-v2/run-cli.js";
import { makeTmpProject, removeProject } from "../agent-v2/support.js";

vi.setConfig({ testTimeout: 120_000 });

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const DEMO = join(REPO, "examples/demo-app");
const GOLDEN = join(REPO, "tests/golden/demo-app");
const TSX = join(REPO, "node_modules/tsx/dist/cli.mjs");
const CLI = join(REPO, "src/cli/index.ts");
const MAX_SECONDS = 30;

/** Result of one CLI run: its exit code and its standard output without terminal colours. */
interface CliRun {
  readonly status: number;
  readonly stdout: string;
}

interface AuditModule {
  readonly issues?: readonly {
    readonly code: string;
    readonly severity: string;
    readonly location?: { readonly file?: string; readonly line?: number };
  }[];
}

interface AuditJson {
  readonly summary: Readonly<Record<"total" | "critical" | "error" | "warning" | "info", number>>;
  readonly modules: Readonly<Record<string, AuditModule>>;
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;

/** Runs `muraqib audit <args>` from TypeScript source with the demo folder as the working directory. */
function runAudit(args: readonly string[]): CliRun {
  const result = spawnSync(process.execPath, [TSX, CLI, "audit", ...args], { cwd: DEMO, encoding: "utf-8", env: { ...process.env, MURAQIB_ASCII: "0" } });
  return { status: result.status ?? -1, stdout: result.stdout.replace(ANSI, "") };
}

/** Reduces the JSON report to sorted `module|severity|code|file|line` lines, dropping every volatile field. */
function normalizedFindings(stdout: string): string {
  const report = JSON.parse(stdout) as AuditJson;
  const lines: string[] = [];
  for (const [module, result] of Object.entries(report.modules)) {
    for (const issue of result.issues ?? []) {
      lines.push([module, issue.severity, issue.code, issue.location?.file ?? "", issue.location?.line ?? ""].join("|"));
    }
  }
  return `${lines.sort().join("\n")}\n`;
}

/** The text report without the two lines that depend on the machine: the project path and the local time. */
function normalizedText(stdout: string): string {
  return stdout.split("\n").filter((line) => !line.startsWith("📁 Project Root:") && !line.startsWith("⏱️  Generated:")).join("\n");
}

/** Lines of the text report before its footer (the line of `═`). */
const FOOTER_LINE = "═══════════════════════════════════════════════";

function golden(name: string): string {
  return readFileSync(join(GOLDEN, name), "utf-8");
}

describe("examples/demo-app audit", () => {
  test("matches the golden findings, exit code, totals and runtime", () => {
    const started = Date.now();
    const run = runAudit(["--no-interactive", "--format", "json"]);
    const seconds = (Date.now() - started) / 1000;
    expect(run.status).toBe(1);
    expect(seconds).toBeLessThan(MAX_SECONDS);
    expect((JSON.parse(run.stdout) as AuditJson).summary).toMatchObject({ total: 14, critical: 1, error: 3, warning: 7, info: 3 });
    expect(normalizedFindings(run.stdout)).toBe(golden("expected-findings.txt"));
  });

  test("gives the same findings on a second run", () => {
    const first = normalizedFindings(runAudit(["--no-interactive", "--format", "json"]).stdout);
    const second = normalizedFindings(runAudit(["--no-interactive", "--format", "json"]).stdout);
    expect(second).toBe(first);
  });

  test("the default text report matches the golden file and stays within the 60-line budget", () => {
    const run = runAudit(["--no-interactive"]);
    expect(run.status).toBe(1);
    expect(normalizedText(run.stdout)).toBe(golden("expected-text-report.txt"));
    const lines = run.stdout.split("\n");
    expect(lines.indexOf(FOOTER_LINE)).toBeGreaterThan(0);
    expect(lines.indexOf(FOOTER_LINE)).toBeLessThanOrEqual(60);
  });

  test("MURAQIB_ASCII=1 keeps the layout and the line count and leaves no emoji or box characters", () => {
    const plain = runAudit(["--no-interactive"]);
    const result = spawnSync(process.execPath, [TSX, CLI, "audit", "--no-interactive"], { cwd: DEMO, encoding: "utf-8", env: { ...process.env, MURAQIB_ASCII: "1" } });
    const ascii = result.stdout;
    expect(ascii.split("\n")).toHaveLength(plain.stdout.split("\n").length);
    expect(ascii).not.toMatch(/[\u2500-\u257F\u{1F000}-\u{1FAFF}\u2190-\u21FF]/u);
    expect(ascii).toContain("Fix first");
  });

  test("--quiet lists only the critical and error findings and one summary line", () => {
    const run = runAudit(["--no-interactive", "--quiet"]);
    expect(run.status).toBe(1);
    const lines = run.stdout.trim().split("\n");
    expect(lines.at(-1)).toBe("Muraqib: 14 finding(s): 1 critical, 3 error, 7 warning, 3 info (--quiet lists critical and error only)");
    expect(lines.join("\n")).not.toContain("[warning]");
    expect(lines.filter((line) => line.includes("[critical]") || line.includes("[error]"))).toHaveLength(4);
  });

  test("scorecard report matches the golden file", () => {
    const run = runAudit(["--report"]);
    expect(run.stdout).toBe(golden("expected-report.md"));
  });
});

describe("examples/demo-app fixed by muraqib-agent run --yes", () => {
  const roots: string[] = [];
  afterEach(() => roots.splice(0).forEach(removeProject));

  /** A terminal that records what the agent prints and never asks anything. */
  function silentIo(): RunIo & { stdout: string; stderr: string } {
    const io = {
      stdout: "",
      stderr: "",
      interactive: false,
      ask: (): Promise<string> => Promise.resolve(""),
      out: (text: string): void => void (io.stdout += text),
      err: (text: string): void => void (io.stderr += text),
      now: (): Date => new Date("2026-12-15T10:20:30Z"),
      tempDir: (): string => {
        const dir = makeTmpProject("demo-run-report-");
        roots.push(dir);
        return dir;
      },
    };
    return io;
  }

  test("removes the critical finding and reduces the totals", async () => {
    const copy = makeTmpProject("demo-copy-");
    roots.push(copy);
    cpSync(DEMO, copy, { recursive: true });
    const git = (...args: string[]): string => execFileSync("git", args, { cwd: copy, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] });
    git("init", "-q");
    git("add", "-A");
    git("-c", "user.name=demo", "-c", "user.email=demo@example.com", "commit", "-q", "-m", "init");

    // memory-guard measures this very process, so under a loaded CI run it can add a MEMORY_HEAP_FRAGMENTATION warning
    // that has nothing to do with the demo project. Pin the reading so the counts below are about the project only.
    const MB = 1024 * 1024;
    // The fragmentation warning reads the V8 heap statistics, not `process.memoryUsage()`, so pin those too.
    const memory = vi.spyOn(process, "memoryUsage").mockReturnValue({ rss: 80 * MB, heapTotal: 100 * MB, heapUsed: 20 * MB, external: 1 * MB, arrayBuffers: 0 });
    const heap = vi.spyOn(v8, "getHeapStatistics").mockReturnValue({ total_heap_size: 100 * MB, used_heap_size: 20 * MB } as ReturnType<typeof v8.getHeapStatistics>);

    const io = silentIo();
    const started = Date.now();
    let code: number;
    try {
      code = await runRunCli(["--yes", "--project", copy], io);
    } finally {
      memory.mockRestore();
      heap.mockRestore();
    }
    try {
      expect((Date.now() - started) / 1000).toBeLessThan(MAX_SECONDS);
      expect(code).toBe(0);
      expect(io.stdout).toContain("Issues: 14 -> 10  (critical 1 -> 0, error 3 -> 2, warning 7 -> 5, info 3 -> 3)");
      expect(io.stdout).toContain("Fixes applied: 3 of 4 accepted");
    } catch (error) {
      // Vitest's own reporter cannot print a failure on some Node 20 builds (it needs Map.groupBy), so show what the run printed.
      process.stderr.write(`demo-app agent run: exit code ${String(code)}\n--- stdout ---\n${io.stdout}\n--- stderr ---\n${io.stderr}\n`);
      throw error;
    }
  });
});
