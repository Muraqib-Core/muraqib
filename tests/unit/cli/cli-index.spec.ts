import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const { execute, scanMain, workflowRun, runScanAudit } = vi.hoisted(() => ({
  execute: vi.fn(),
  scanMain: vi.fn(),
  workflowRun: vi.fn(),
  runScanAudit: vi.fn(),
}));

vi.mock("../../../src/core/orchestrator.js", () => ({
  AuditOrchestrator: vi.fn(function () {
    return { execute };
  }),
}));
vi.mock("../../../src/core/audit-context.js", () => ({ buildAuditContext: vi.fn(() => ({})) }));
vi.mock("../../../src/scan/bridge.js", () => ({ runScanAudit }));
vi.mock("../../../src/scan/cli.js", () => ({ main: scanMain }));
vi.mock("../../../src/cli/audit-cli.js", () => ({ run: workflowRun }));
const ui = vi.hoisted(() => ({
  promptScanChoices: vi.fn(),
  promptCategories: vi.fn(),
  promptSecurityUrl: vi.fn(),
  promptAfterReport: vi.fn(),
  showFixes: vi.fn(),
  showAssistantPrompt: vi.fn(),
  showReport: vi.fn(),
  showIntro: vi.fn(),
  showOutro: vi.fn(),
  showCancelled: vi.fn(),
}));
vi.mock("../../../src/cli/interactive.js", async (orig) => ({
  ...(await orig<typeof import("../../../src/cli/interactive.js")>()),
  ...ui,
  withSpinner: <T>(_l: string, task: () => Promise<T>): Promise<T> => task(),
}));

import { createAuditReport, runCli } from "../../../src/cli/index.js";

const moduleResult = (name: string, severities: string[]): unknown => ({
  status: "issues",
  module: name,
  message: "",
  timestamp: 0,
  duration: 0,
  issues: severities.map((severity, i) => ({
    code: `${name}-${i}`,
    severity,
    title: "t",
    message: "m",
  })),
});

function unified(...results: unknown[]): unknown {
  return { success: true, results, findings: [], summary: {} };
}

describe("CLI entry (runCli)", () => {
  let out: string[] = [];
  let dir = "";

  beforeEach(() => {
    out = [];
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-cli-"));
    execute.mockReset();
    scanMain.mockReset();
    workflowRun.mockReset();
    runScanAudit.mockReset();
    execute.mockResolvedValue(unified());
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => {
      out.push(a.join(" "));
    });
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => {
      out.push(a.join(" "));
    });
    process.exitCode = undefined;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
    process.exitCode = undefined;
  });

  test("returns 0 and prints a text report for a clean project", async () => {
    expect(await runCli(["-p", dir])).toBe(0);
    expect(out.length).toBeGreaterThan(0);
  });

  test("fails fast when the project path does not exist", async () => {
    const missing = path.join(dir, "does-not-exist");
    for (const args of [["-p", missing], ["agent", "-p", missing], ["-p", missing, "resolve"]]) {
      out = [];
      expect(await runCli(args)).toBe(1);
      expect(out.join("\n")).toContain("Project path not found");
    }
    expect(execute).not.toHaveBeenCalled();
    expect(scanMain).not.toHaveBeenCalled();
  });

  test("warns instead of silently ignoring a positional directory after audit", async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-other-"));
    try {
      expect(await runCli(["audit", other, "-p", dir])).toBe(0);
      expect(out.join("\n")).toContain(`Ignoring '${other}'; use -p <path> to choose the project`);
      expect(execute).toHaveBeenCalledTimes(1);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  test("warns about a path-looking positional even when it does not exist, and never reads it as the project", async () => {
    expect(await runCli(["audit", "./no-such-app", "-p", dir])).toBe(0);
    expect(out.join("\n")).toContain("Ignoring './no-such-app'; use -p <path> to choose the project");
  });

  test("does not warn for flag values or commands, and a plain word is an unknown command (exit 2), not a path", async () => {
    expect(await runCli(["audit", "-p", dir, "--format", "json"])).toBe(0);
    expect(await runCli(["-p", dir, "whatever"])).toBe(2);
    expect(out.join("\n")).not.toContain("Ignoring");
  });

  test("rejects a project path that is a file", async () => {
    const file = path.join(dir, "file.txt");
    fs.writeFileSync(file, "x");
    expect(await runCli(["-p", file])).toBe(1);
  });

  test("expands a leading ~ to the home directory", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-home-"));
    fs.mkdirSync(path.join(home, "my-app"));
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    try {
      expect(await runCli(["agent", "-p", "~/my-app"])).toBe(0);
      expect(JSON.parse(out.join("\n")).projectRoot).toBe(path.join(home, "my-app"));
    } finally {
      vi.unstubAllEnvs();
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  test("agent command prints a deterministic JSON report and maps the verdict to the exit code", async () => {
    execute.mockResolvedValue(unified(moduleResult("m", ["error", "info"])));
    expect(await runCli(["agent", "-p", dir, "--max-issues", "1"])).toBe(1);
    const report = JSON.parse(out.join("\n"));
    expect(report).toMatchObject({ schemaVersion: "1.3", ok: true, verdict: "fail", truncated: 1 });
    expect(report.issues).toHaveLength(1);

    out = [];
    execute.mockResolvedValue(unified());
    expect(await runCli(["agent", "-p", dir])).toBe(0);
    expect(JSON.parse(out.join("\n")).verdict).toBe("pass");
  });

  test("agent command can write to --output", async () => {
    const file = path.join(dir, "agent.json");
    expect(await runCli(["agent", "-p", dir, "-o", file])).toBe(0);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).schemaVersion).toBe("1.3");
  });

  test("context and tool-schema print machine-readable JSON", async () => {
    expect(await runCli(["context"])).toBe(0);
    expect(JSON.parse(out.join("\n")).name).toBe("muraqib");
    out = [];
    expect(await runCli(["tool-schema"])).toBe(0);
    expect(JSON.parse(out.join("\n"))[0].name).toBe("muraqib_audit");
  });

  test("--json is shorthand for --format json", async () => {
    expect(await runCli(["--json", "-p", dir])).toBe(0);
    expect(() => JSON.parse(out.join("\n"))).not.toThrow();
  });

  test("--report is shorthand for --format md and prints the scorecard", async () => {
    execute.mockResolvedValue(unified(moduleResult("security-guard", ["warning"])));
    expect(await runCli(["--report", "-p", dir])).toBe(0);
    const printed = out.join("\n");
    expect(printed).toContain("# Muraqib Security Scorecard");
    expect(printed).toContain("**Overall score: 96/100 (grade A)**");
  });

  test("--format md and --format markdown both select the Markdown report", async () => {
    for (const value of ["md", "markdown"]) {
      out = [];
      expect(await runCli(["-p", dir, "--format", value])).toBe(0);
      expect(out.join("\n")).toContain("# Muraqib Security Scorecard");
    }
  });

  test("the scorecard hard-caps at 59 and keeps the blocking exit code for a critical finding", async () => {
    execute.mockResolvedValue(unified(moduleResult("security-guard", ["critical"])));
    expect(await runCli(["-p", dir, "--report"])).toBe(1);
    expect(out.join("\n")).toContain("**Overall score: 59/100 (grade F)**");
  });

  test("--report --output writes the Markdown to a file (CI step summary)", async () => {
    const file = path.join(dir, "summary.md");
    expect(await runCli(["-p", dir, "--report", "-o", file])).toBe(0);
    expect(fs.readFileSync(file, "utf8")).toContain("# Muraqib Security Scorecard");
  });

  test("returns 1 when critical or error issues exist", async () => {
    execute.mockResolvedValue(unified(moduleResult("m", ["critical"])));
    expect(await runCli(["-p", dir])).toBe(1);
    execute.mockResolvedValue(unified(moduleResult("m", ["error"])));
    expect(await runCli(["-p", dir])).toBe(1);
  });

  test("warnings fail only with --fail-on-warning", async () => {
    execute.mockResolvedValue(unified(moduleResult("m", ["warning"])));
    expect(await runCli(["-p", dir])).toBe(0);
    expect(await runCli(["-p", dir, "--fail-on-warning"])).toBe(1);
  });

  test("filters modules by name with --modules", async () => {
    execute.mockResolvedValue(
      unified(moduleResult("memory-guard", ["error"]), moduleResult("security-guard", []))
    );
    expect(await runCli(["-p", dir, "-m", "security", "-f", "json"])).toBe(0);
    const printed = out.join("\n");
    expect(printed).toContain("security-guard");
    expect(printed).not.toContain("memory-guard");
  });

  test("writes the report to a file with --output", async () => {
    const file = path.join(dir, "report.json");
    expect(await runCli(["-p", dir, "-f", "json", "-o", file, "-v"])).toBe(0);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).projectRoot).toBe(dir);
    expect(out.join("\n")).toContain("Report saved to");
    expect(out.join("\n")).toContain("Audit completed successfully");
  });

  test("ignores an unsupported --format value", async () => {
    expect(await runCli(["-p", dir, "--format", "yaml"])).toBe(0);
  });

  test("runs the scan layer when --osv, --docker or --ai-advisory is given", async () => {
    runScanAudit.mockResolvedValue({
      result: { module: "scan", status: "ok", issues: [], message: "", timestamp: 0, duration: 0 },
      report: { aiAdvisory: "ai text" },
    });
    expect(await runCli(["-p", dir, "--osv", "--ai-advisory", "-f", "json"])).toBe(0);
    expect(runScanAudit).toHaveBeenCalledWith(dir, { enableAi: true, dockerNative: false });
    expect(out.join("\n")).toContain("ai text");
  });

  test("-e and --engine select the scan policy mode and engine and imply the scan layer", async () => {
    runScanAudit.mockResolvedValue({
      result: { module: "scan", status: "ok", issues: [], message: "", timestamp: 0, duration: 0 },
      report: { aiAdvisory: null },
    });
    expect(await runCli(["-p", dir, "-e", "prod", "--engine", "zod", "-f", "json"])).toBe(0);
    expect(runScanAudit).toHaveBeenCalledWith(dir, { enableAi: false, dockerNative: false, mode: "prod", engine: "zod" });
    expect(await runCli(["-p", dir, "--env", "build", "-f", "json"])).toBe(0);
    expect(runScanAudit).toHaveBeenLastCalledWith(dir, { enableAi: false, dockerNative: false, mode: "build" });
  });

  test("rejects an invalid environment mode or validation engine", async () => {
    expect(await runCli(["-p", dir, "-e", "staging"])).toBe(1);
    expect(out.join("\n")).toContain("Invalid environment mode 'staging'");
    expect(await runCli(["-p", dir, "--engine", "joi"])).toBe(1);
    expect(out.join("\n")).toContain("Invalid validation engine 'joi'");
    expect(await runCli(["-p", dir, "--engine"])).toBe(1);
    expect(runScanAudit).not.toHaveBeenCalled();
  });

  test("does not run the scan layer by default", async () => {
    await runCli(["-p", dir]);
    expect(runScanAudit).not.toHaveBeenCalled();
  });

  test("delegates resolve, image and runtime commands to the scan CLI", async () => {
    scanMain.mockImplementation(async () => {
      process.exitCode = 2;
    });
    expect(await runCli(["image", "nginx"])).toBe(2);
    expect(scanMain).toHaveBeenCalledWith(["image", "nginx"]);
    scanMain.mockResolvedValue(undefined);
    expect(await runCli(["runtime"])).toBe(0);
    expect(await runCli(["resolve", "--osv"])).toBe(0);
  });

  test("runs resolve inside the project root when it follows the options", async () => {
    const cwd = process.cwd();
    const chdir = vi.spyOn(process, "chdir").mockImplementation(() => undefined);
    scanMain.mockResolvedValue(undefined);
    expect(await runCli(["-p", dir, "-v", "resolve", "--package", "lodash", "--version", "1.0.0"])).toBe(0);
    expect(chdir).toHaveBeenCalledWith(dir);
    expect(scanMain).toHaveBeenCalledWith(["resolve"]);
    expect(process.cwd()).toBe(cwd);
  });

  test("delegates workflow-style flags to the workflow CLI", async () => {
    workflowRun.mockImplementation(async () => {
      process.exitCode = 4;
    });
    expect(await runCli(["--skip-network"])).toBe(4);
    process.exitCode = undefined;
    workflowRun.mockResolvedValue(undefined);
    expect(await runCli(["--url", "http://x"])).toBe(0);
    expect(workflowRun).toHaveBeenCalledTimes(2);
  });

  test("prints help and exits with 0 for --help", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("exit");
    }) as never);
    expect(await runCli(["--help"])).toBe(1); // exit mock throws -> caught -> 1
    expect(exit).toHaveBeenCalledWith(0);
    expect(out.join("\n")).toContain("Muraqib Core CLI - Help");

    out = [];
    await runCli(["-p", dir, "resolve", "--help"]);
    expect(out.join("\n")).toContain("Muraqib Resolve");
  });

  test("prints the version for --version in audit mode", async () => {
    vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("exit");
    }) as never);
    await runCli(["--version"]);
    expect(out.join("\n")).toContain("Muraqib Core v");
    expect(out.join("\n")).not.toContain("v1.0.0");
  });

  test("returns 1 and prints the error when the orchestrator throws", async () => {
    execute.mockRejectedValue(new Error("kaboom"));
    expect(await runCli(["-p", dir])).toBe(1);
    expect(out.join("\n")).toContain("kaboom");
    execute.mockRejectedValue("string failure");
    expect(await runCli(["-p", dir])).toBe(1);
  });

  describe("interactive mode (TTY)", () => {
    const setTty = (v: boolean): void => {
      Object.defineProperty(process.stdout, "isTTY", { value: v, configurable: true });
      Object.defineProperty(process.stdin, "isTTY", { value: v, configurable: true });
    };
    let savedCi: string | undefined;

    beforeEach(() => {
      savedCi = process.env["CI"];
      delete process.env["CI"];
      Object.values(ui).forEach((f) => f.mockReset());
      setTty(true);
    });
    afterEach(() => {
      setTty(false);
      if (savedCi === undefined) delete process.env["CI"];
      else process.env["CI"] = savedCi;
    });

    test("shows intro/outro around a normal run without prompting", async () => {
      expect(await runCli(["-p", dir])).toBe(0);
      expect(ui.showIntro).toHaveBeenCalled();
      expect(ui.showOutro).toHaveBeenCalled();
      expect(ui.promptScanChoices).not.toHaveBeenCalled();
    });

    test("-i prompts for scans and enables the scan layer", async () => {
      ui.promptCategories.mockResolvedValue({ modules: undefined, ids: ["full"] });
      ui.promptAfterReport.mockResolvedValue("done");
      ui.promptScanChoices.mockResolvedValue({ osv: true, docker: false, aiAdvisory: false });
      runScanAudit.mockResolvedValue({
        result: { module: "scan", status: "ok", issues: [], message: "", timestamp: 0, duration: 0 },
        report: { aiAdvisory: null },
      });
      expect(await runCli(["-p", dir, "-i"])).toBe(0);
      expect(ui.promptScanChoices).toHaveBeenCalled();
      expect(runScanAudit).toHaveBeenCalled();
      expect(ui.showReport).toHaveBeenCalled();
    });

    test("-i category choice filters modules and asks for a security URL", async () => {
      ui.promptCategories.mockResolvedValue({ modules: ["security-guard"], ids: ["security"] });
      ui.promptSecurityUrl.mockResolvedValue("http://localhost:3000");
      ui.promptScanChoices.mockResolvedValue({ osv: false, docker: false, aiAdvisory: false });
      ui.promptAfterReport.mockResolvedValue("done");
      expect(await runCli(["-p", dir, "-i"])).toBe(0);
      expect(ui.promptSecurityUrl).toHaveBeenCalled();
    });

    test("-i keeps offering follow-ups until done: fixes, AI hand-off, every issue, HTML", async () => {
      execute.mockResolvedValue(unified(moduleResult("a", ["error"])));
      ui.promptCategories.mockResolvedValue({ modules: undefined, ids: ["full"] });
      ui.promptScanChoices.mockResolvedValue({ osv: false, docker: false, aiAdvisory: false });
      ui.promptAfterReport
        .mockResolvedValueOnce("fixes")
        .mockResolvedValueOnce("ai")
        .mockResolvedValueOnce("all")
        .mockResolvedValueOnce("html")
        .mockResolvedValueOnce("done");
      const cwd = process.cwd();
      process.chdir(dir);
      try {
        expect(await runCli(["-p", dir, "-i"])).toBe(1);
      } finally {
        process.chdir(cwd);
      }
      expect(ui.promptAfterReport).toHaveBeenCalledTimes(5);
      expect(ui.promptAfterReport).toHaveBeenCalledWith(true);
      expect(ui.showFixes).toHaveBeenCalledTimes(1);
      expect(ui.showAssistantPrompt).toHaveBeenCalledTimes(1);
      expect(fs.existsSync(path.join(dir, "muraqib-report.html"))).toBe(true);
      expect(out.join("\n")).toContain("Muraqib Audit Report");
    });

    test("-i without a usable terminal says so and still audits", async () => {
      setTty(false);
      expect(await runCli(["-p", dir, "-i"])).toBe(0);
      expect(ui.promptCategories).not.toHaveBeenCalled();
      expect(out.join("\n")).toContain("Interactive mode needs a terminal");
    });

    test("-i with explicit --modules skips the category prompt", async () => {
      ui.promptScanChoices.mockResolvedValue({ osv: false, docker: false, aiAdvisory: false });
      ui.promptAfterReport.mockResolvedValue("done");
      await runCli(["-p", dir, "-i", "-m", "memory"]);
      expect(ui.promptCategories).not.toHaveBeenCalled();
    });

    test("cancelling the category prompt exits with 130", async () => {
      ui.promptCategories.mockResolvedValue(null);
      expect(await runCli(["-p", dir, "-i"])).toBe(130);
    });

    test("cancelling the prompt exits with 130", async () => {
      ui.promptCategories.mockResolvedValue({ modules: undefined, ids: ["full"] });
      ui.promptScanChoices.mockResolvedValue(null);
      expect(await runCli(["-p", dir, "--interactive"])).toBe(130);
      expect(ui.showCancelled).toHaveBeenCalled();
    });

    test("--no-interactive and --json skip the UI", async () => {
      await runCli(["-p", dir, "--no-interactive"]);
      await runCli(["-p", dir, "--json"]);
      expect(ui.showIntro).not.toHaveBeenCalled();
    });
  });
});

describe("createAuditReport", () => {
  test("summarises issues by severity", async () => {
    execute.mockResolvedValue(
      unified(moduleResult("a", ["critical", "error", "warning", "info", "info"]))
    );
    const report = await createAuditReport({
      projectRoot: "/p",
      format: "json",
      verbose: false,
      failOnWarning: false,
    } as never);
    expect(report.summary).toEqual({ total: 5, critical: 1, error: 1, warning: 1, info: 2 });
    expect(Object.keys(report.modules)).toEqual(["a"]);
  });

});
