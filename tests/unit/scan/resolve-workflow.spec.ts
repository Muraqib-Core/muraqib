import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const h = vi.hoisted(() => ({
  select: vi.fn(),
  note: vi.fn(),
  cancel: vi.fn(),
  isCancel: vi.fn((v: unknown) => v === "__cancel__"),
  spinner: { start: vi.fn(), stop: vi.fn() },
  run: vi.fn(),
  generatePlans: vi.fn(),
  apply: vi.fn(),
}));

vi.mock("@clack/prompts", () => ({
  select: h.select,
  note: h.note,
  cancel: h.cancel,
  isCancel: h.isCancel,
  spinner: () => h.spinner,
}));
vi.mock("../../../src/scan/core/runner/audit-runner.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/scan/core/runner/audit-runner.js")>()),
  AuditRunner: class {
    run = h.run;
  },
}));
vi.mock("../../../src/scan/core/resolution/dependency-graph.js", () => ({
  DependencyGraph: class {
    packageManager = "npm";
  },
}));
vi.mock("../../../src/scan/core/resolution/resolution-engine.js", () => ({
  ResolutionEngine: class {
    generatePlans = h.generatePlans;
  },
}));
vi.mock("../../../src/scan/core/resolution/resolution-applier.js", () => ({
  ResolutionApplier: class {
    apply = h.apply;
  },
}));

import { runResolveWorkflow, startHeartbeat } from "../../../src/scan/cli/resolve-workflow.js";
import type { ProjectContext } from "../../../src/scan/core/context/project-context.js";

const context = { projectPath: "/tmp/project" } as unknown as ProjectContext;

function makePlan(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    title: `Plan ${id}`,
    planName: `Upgrade lodash (${id})`,
    reason: "advisory",
    changes: [
      { packageName: "lodash", currentVersion: "4.0.0", targetVersion: "4.17.21", direction: "upgrade", reason: "CVE fix" },
    ],
    findingsResolved: [{ dependencyProblem: { advisoryCount: 2 } }],
    securityImpact: "Removes 2 advisories",
    compatibility: "Compatible",
    risk: "Low",
    affectedPackages: ["lodash"],
    ...overrides,
  };
}

describe("runResolveWorkflow", () => {
  let logs: string[];
  let exitSpy: ReturnType<typeof vi.spyOn>;
  const stdinIsTTY = process.stdin.isTTY;

  beforeEach(() => {
    vi.clearAllMocks();
    logs = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.join(" "));
    });
    // process.exit must stop the workflow like the real one does.
    exitSpy = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`exit:${code}`);
    }) as never);
    h.run.mockResolvedValue({ findings: [], scannerCoverage: [] });
    process.stdin.isTTY = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    process.exitCode = undefined;
    process.stdin.isTTY = stdinIsTTY;
  });

  test("exits 1 when the dependency scan fails", async () => {
    h.run.mockRejectedValue(new Error("boom"));
    await expect(runResolveWorkflow(context)).rejects.toThrow("exit:1");
    expect(h.spinner.stop).toHaveBeenCalledWith("Failed to scan project dependencies.");
    expect(logs.join("\n")).toContain("boom");
  });

  test("handles non-Error scan failures", async () => {
    h.run.mockRejectedValue("plain");
    await expect(runResolveWorkflow(context)).rejects.toThrow("exit:1");
    expect(logs.join("\n")).toContain("plain");
  });

  test("names the nested apps to run it in when the root has no package.json", async () => {
    const at = (file: string): unknown => ({ dependencyProblem: {}, location: { file } });
    h.run.mockResolvedValue({ findings: [at("web/package.json"), at("backend/package.json"), at("web/package.json"), at("web/package-lock.json")], scannerCoverage: [] });
    await expect(runResolveWorkflow(context)).rejects.toThrow("exit:0");
    expect(h.note).toHaveBeenCalledWith(expect.stringMatching(/2 app\(s\).*\nmuraqib -p backend resolve\nmuraqib -p web resolve$/), expect.any(String));
    expect(h.generatePlans).not.toHaveBeenCalled();
  });

  test("reports clean dependencies and exits 0 when there are no plans", async () => {
    h.generatePlans.mockReturnValue([]);
    await expect(runResolveWorkflow(context)).rejects.toThrow("exit:0");
    expect(h.note).toHaveBeenCalledWith(expect.stringContaining("No resolvable"), expect.any(String));
  });

  test("without a terminal it lists every candidate, asks nothing and changes nothing", async () => {
    process.stdin.isTTY = false;
    h.generatePlans.mockReturnValue([makePlan("a"), makePlan("b")]);
    await runResolveWorkflow(context);
    expect(logs.join("\n")).toContain("Upgrade lodash (a)");
    expect(logs.join("\n")).toContain("Upgrade lodash (b)");
    expect(logs.join("\n")).toContain("nothing was changed");
    expect(h.select).not.toHaveBeenCalled();
    expect(h.apply).not.toHaveBeenCalled();
  });

  test("cancels without changes when the user dismisses candidate selection", async () => {
    h.generatePlans.mockReturnValue([makePlan("a"), makePlan("b")]);
    h.select.mockResolvedValueOnce("__cancel__");
    await runResolveWorkflow(context);
    expect(h.cancel).toHaveBeenCalledWith(expect.stringContaining("No changes were applied"));
    expect(h.apply).not.toHaveBeenCalled();
  });

  test("cancels when the selected plan no longer exists", async () => {
    h.generatePlans.mockReturnValue([makePlan("a"), makePlan("b")]);
    h.select.mockResolvedValueOnce("missing");
    await runResolveWorkflow(context);
    expect(h.cancel).toHaveBeenCalledWith(expect.stringContaining("no longer available"));
    expect(h.apply).not.toHaveBeenCalled();
  });

  test("does not apply anything when approval is declined", async () => {
    h.generatePlans.mockReturnValue([makePlan("a")]);
    h.select.mockResolvedValueOnce("no");
    await runResolveWorkflow(context);
    expect(h.apply).not.toHaveBeenCalled();
    expect(logs.join("\n")).toContain("No changes were applied");
  });

  test("does not apply anything when approval is cancelled", async () => {
    h.generatePlans.mockReturnValue([makePlan("a")]);
    h.select.mockResolvedValueOnce("__cancel__");
    await runResolveWorkflow(context);
    expect(h.apply).not.toHaveBeenCalled();
  });

  test("lets the user pick among several plans and applies the approved one", async () => {
    const plans = [makePlan("a"), makePlan("b")];
    h.generatePlans.mockReturnValue(plans);
    h.select.mockResolvedValueOnce("b").mockResolvedValueOnce("yes");
    h.apply.mockResolvedValue({
      status: "applied",
      applied: true,
      message: "ok",
      verificationResults: [
        { step: "build", passed: true, status: "passed", message: "fine" },
        { step: "tests", passed: false },
      ],
    });
    await runResolveWorkflow(context);
    expect(h.apply).toHaveBeenCalledWith(plans[1], "approved");
    const out = logs.join("\n");
    expect(out).toContain("Build: passed");
    expect(out).toContain("Tests: unknown");
    expect(out).toContain("Resolution completed successfully");
  });

  test("reports a stale plan", async () => {
    h.generatePlans.mockReturnValue([makePlan("a")]);
    h.select.mockResolvedValueOnce("yes");
    h.apply.mockResolvedValue({ status: "stale", applied: false, message: "project changed" });
    await runResolveWorkflow(context);
    expect(logs.join("\n")).toContain("project changed");
  });

  test("reports a failed apply", async () => {
    h.generatePlans.mockReturnValue([makePlan("a")]);
    h.select.mockResolvedValueOnce("yes");
    h.apply.mockResolvedValue({ status: "failed", applied: false, message: "install failed" });
    await runResolveWorkflow(context);
    expect(logs.join("\n")).toContain("Failed to apply resolution: install failed");
  });

  test("prints the applier message when the status is not 'applied'", async () => {
    h.generatePlans.mockReturnValue([makePlan("a")]);
    h.select.mockResolvedValueOnce("yes");
    h.apply.mockResolvedValue({ status: "rolled-back", applied: true, message: "rolled back after failure" });
    await runResolveWorkflow(context);
    const out = logs.join("\n");
    expect(out).toContain("rolled back after failure");
    expect(out).not.toContain("Resolution completed successfully");
  });

  test("renders limitations, incompatibility and a singular advisory", async () => {
    h.generatePlans.mockReturnValue([
      makePlan("a", {
        compatibility: "Incompatible",
        limitations: ["Peer range unverified"],
        findingsResolved: [],
        changes: [{ packageName: "x", currentVersion: "1.0.0", targetVersion: "2.0.0", direction: "upgrade" }],
      }),
    ]);
    h.select.mockResolvedValueOnce("no");
    await runResolveWorkflow(context);
    const out = logs.join("\n");
    expect(out).toContain("Limitations:");
    expect(out).toContain("Peer range unverified");
    expect(out).toContain("✗ Incompatible");
    expect(out).toContain("1 known security advisory.");
    expect(out).not.toContain("Reason:");
  });

  test("never touches process.exit on the happy path", async () => {
    h.generatePlans.mockReturnValue([makePlan("a")]);
    h.select.mockResolvedValueOnce("no");
    await runResolveWorkflow(context);
    expect(exitSpy).not.toHaveBeenCalled();
  });

  test("tells the user the install can take minutes and how to cancel, before it starts", async () => {
    h.generatePlans.mockReturnValue([makePlan("a")]);
    h.select.mockResolvedValueOnce("yes");
    let outputWhenApplyStarted = "";
    h.apply.mockImplementation(async () => {
      outputWhenApplyStarted = logs.join("\n");
      return { status: "applied", applied: true, message: "ok", verificationResults: [] };
    });
    await runResolveWorkflow(context);
    expect(outputWhenApplyStarted).toContain("This can take several minutes; press Ctrl+C to cancel and restore package.json and the lockfile.");
  });

  test("prints a heartbeat while the install runs and stops it afterwards", async () => {
    vi.useFakeTimers();
    h.generatePlans.mockReturnValue([makePlan("a")]);
    h.select.mockResolvedValueOnce("yes");
    h.apply.mockImplementation(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
      return { status: "applied", applied: true, message: "ok", verificationResults: [] };
    });
    await runResolveWorkflow(context);
    const beats = logs.filter((line) => line.includes("still running"));
    expect(beats).toHaveLength(2);
    expect(beats[0]).toContain("npm install still running (15s elapsed)");
    const before = logs.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(logs).toHaveLength(before);
  });

  test("a cancelled apply reports the restore and exits 130 for SIGINT", async () => {
    h.generatePlans.mockReturnValue([makePlan("a")]);
    h.select.mockResolvedValueOnce("yes");
    h.apply.mockResolvedValue({ status: "failed", applied: false, cancelled: true, signal: "SIGINT", message: "Cancelled. restored" });
    await runResolveWorkflow(context);
    expect(logs.join("\n")).toContain("Cancelled. restored");
    expect(logs.join("\n")).not.toContain("Failed to apply resolution");
    expect(process.exitCode).toBe(130);
  });

  test("a SIGTERM cancel exits 143", async () => {
    h.generatePlans.mockReturnValue([makePlan("a")]);
    h.select.mockResolvedValueOnce("yes");
    h.apply.mockResolvedValue({ status: "failed", applied: false, cancelled: true, signal: "SIGTERM", message: "Cancelled." });
    await runResolveWorkflow(context);
    expect(process.exitCode).toBe(143);
  });

  test("a failed apply exits non-zero", async () => {
    h.generatePlans.mockReturnValue([makePlan("a")]);
    h.select.mockResolvedValueOnce("yes");
    h.apply.mockResolvedValue({ status: "failed", applied: false, message: "install failed" });
    await runResolveWorkflow(context);
    expect(process.exitCode).toBe(1);
  });
});

describe("startHeartbeat", () => {
  afterEach(() => vi.useRealTimers());

  test("writes one line per interval until stopped", () => {
    vi.useFakeTimers();
    const lines: string[] = [];
    const stop = startHeartbeat((line) => lines.push(line), "pnpm install", 1000);
    vi.advanceTimersByTime(3000);
    stop();
    vi.advanceTimersByTime(5000);
    expect(lines).toHaveLength(3);
    expect(lines[2]).toContain("pnpm install still running (3s elapsed)");
  });
});
