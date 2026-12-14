import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { workflowRun } = vi.hoisted(() => ({ workflowRun: vi.fn() }));
// Only the legacy workflow runner is replaced; the real guards and the real argument parser run.
vi.mock("../../../src/cli/audit-cli.js", () => ({ run: workflowRun }));

import { runCli } from "../../../src/cli/index.js";

interface JsonReport {
  modules: Record<string, unknown>;
}

let dir: string;
let output: string[];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-routing-"));
  fs.writeFileSync(path.join(dir, "package.json"), '{"name":"x","version":"1.0.0"}\n');
  workflowRun.mockReset();
  output = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    output.push(args.map(String).join(" "));
  });
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    output.push(String(chunk));
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

function report(): JsonReport {
  const text = output.join("\n");
  return JSON.parse(text.slice(text.indexOf("{"))) as JsonReport;
}

describe("runCli routing", () => {
  test("--modules produces a JSON report from the main CLI", async () => {
    await runCli(["audit", "-p", dir, "--json", "--no-interactive", "--modules", "memory"]);
    expect(Object.keys(report().modules)).toEqual(["memory-guard"]);
    expect(workflowRun).not.toHaveBeenCalled();
  });

  test("--skip-modules produces a JSON report from the main CLI, without the skipped module", async () => {
    await runCli(["audit", "-p", dir, "--json", "--no-interactive", "--modules", "memory,config", "--skip-modules", "memory"]);
    expect(Object.keys(report().modules)).toEqual(["config-guard"]);
    expect(workflowRun).not.toHaveBeenCalled();
  });

  test("--skip-modules alone leaves out the secret and env-docs guards", async () => {
    await runCli(["audit", "-p", dir, "--json", "--no-interactive", "--skip-modules", "secret-guard,env-docs-guard"]);
    const modules = Object.keys(report().modules);
    expect(modules).toContain("memory-guard");
    expect(modules).not.toContain("secret-guard");
    expect(modules).not.toContain("env-docs-guard");
  });

  test.each(["--skip-env", "--skip-network", "--skip-memory", "--skip-security", "--skip-dead-code", "--skip-dependencies", "--skip-async", "--skip-config", "--skip-performance", "--skip-optimizer", "--skip-render-blocking"])(
    "the legacy flag %s still goes to the workflow runner",
    async (flag) => {
      await runCli(["audit", "-p", dir, flag]);
      expect(workflowRun).toHaveBeenCalledTimes(1);
    },
  );
});
