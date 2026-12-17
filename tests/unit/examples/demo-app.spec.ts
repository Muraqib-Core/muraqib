/**
 * Golden-file tests for `examples/demo-app`, the deterministic audit target used for demos.
 * The audit is run through the real CLI entry point with the demo folder as the working directory;
 * volatile fields (timestamps, durations, memory sizes, paths, tool version) are removed before comparing.
 * If a seeded flaw changes, update the files in `tests/golden/demo-app/` in the same commit.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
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
  const result = spawnSync(process.execPath, [TSX, CLI, "audit", ...args], { cwd: DEMO, encoding: "utf-8" });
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

  test("scorecard report matches the golden file", () => {
    const run = runAudit(["--report"]);
    expect(run.stdout).toBe(golden("expected-report.md"));
  });
});

/** Replaces the fields that change between runs and machines (version, project root, generated time). */
function normalizedHtml(html: string): string {
  return html
    .replaceAll(DEMO, "<ROOT>")
    .replace(/Heap \d+MB \/ RSS \d+MB/, "Heap <N>MB / RSS <N>MB")
    .replace(/(<span class="version">)[^<]*/, "$1<VERSION>")
    .replace(/(<time datetime=")[^"]*">[^<]*/, "$1<TIME>\">&lt;TIME>");
}

describe("examples/demo-app HTML report", () => {
  const run = runAudit(["--no-interactive", "--format", "html"]);

  test("lists all 14 issues with score 17/100, grade F and exit code 1", () => {
    expect(run.status).toBe(1);
    expect(run.stdout.match(/<li class="row issue" id="i-\d+"/g)).toHaveLength(14);
    expect(run.stdout).toContain("Showing 14 of 14");
    expect(run.stdout).toContain('<span class="v">17</span><span class="of">/100</span>');
    expect(run.stdout).toContain('grade-sq tone-error strong" role="img" aria-label="Grade F"');
    expect(run.stdout).toContain('<span class="ec">Exit code 1</span>');
    expect(run.stdout).toContain("src/server.ts:4");
  });

  test("matches the golden HTML report", () => {
    expect(normalizedHtml(run.stdout)).toBe(golden("expected-report.html"));
  });
});

describe("examples/demo-app fixed by muraqib-agent run --yes", () => {
  const roots: string[] = [];
  afterEach(() => roots.splice(0).forEach(removeProject));

  /** A terminal that records what the agent prints and never asks anything. */
  function silentIo(): RunIo & { stdout: string } {
    const io = {
      stdout: "",
      interactive: false,
      ask: (): Promise<string> => Promise.resolve(""),
      out: (text: string): void => void (io.stdout += text),
      err: (): void => undefined,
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

    const io = silentIo();
    const started = Date.now();
    const code = await runRunCli(["--yes", "--project", copy], io);
    expect((Date.now() - started) / 1000).toBeLessThan(MAX_SECONDS);
    expect(code).toBe(0);
    expect(io.stdout).toContain("Issues: 14 -> 10  (critical 1 -> 0, error 3 -> 2, warning 7 -> 5, info 3 -> 3)");
    expect(io.stdout).toContain("Fixes applied: 3 of 4 verified");
  });
});
