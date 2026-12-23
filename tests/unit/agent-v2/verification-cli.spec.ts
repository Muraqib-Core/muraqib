import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { runAgentCli } from "../../../src/agent-v2/cli.js";
import { put } from "./fix/helpers.js";

vi.setConfig({ testTimeout: 120_000 });

let out: string[];
let err: string[];
const roots: string[] = [];

beforeEach(() => {
  out = [];
  err = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    out.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    err.push(String(chunk));
    return true;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true }));
});

function project(withTest: boolean): string {
  const root = mkdtempSync(join(tmpdir(), "agent-v2-vcli-"));
  roots.push(root);
  put(root, "package.json", JSON.stringify({ name: "p", version: "1.0.0", ...(withTest ? { scripts: { test: "node -e 0" } } : {}) }));
  put(root, ".gitignore", "node_modules\n");
  return root;
}

describe("plan --json and the verification layers", () => {
  test("adds an optional verification key and keeps schemaVersion 1.0", async () => {
    const root = project(true);
    expect(await runAgentCli(["plan", "--json", "--project", root])).toBe(0);
    const plan = JSON.parse(out.join("")) as { schemaVersion: string; verification: Record<string, { available: boolean; via?: string; reason?: string }> };
    expect(plan.schemaVersion).toBe("1.0");
    expect(plan.verification["audit"]?.available).toBe(true);
    expect(plan.verification["tests"]).toEqual({ available: true, via: "npm test" });
    expect(plan.verification["tsc"]).toEqual({ available: false, reason: "no tsconfig.json" });
  });

  test("the text plan is unchanged: no verification block", async () => {
    expect(await runAgentCli(["plan", "--project", project(true)])).toBe(0);
    expect(out.join("")).not.toContain("verification");
  });
});

describe("the gate flags", () => {
  test("fix, run and pr-description document --no-tsc-gate and --no-test-gate", async () => {
    for (const command of ["fix", "run", "pr-description"]) {
      out.length = 0;
      await runAgentCli([command, "--help"]);
      const help = out.join("");
      expect(help, command).toContain("--no-tsc-gate");
      expect(help, command).toContain("--no-test-gate");
      expect(help, command).toContain("--no-lint-gate");
    }
  });

  test("fix prints the cost of the test gate before it starts, and nothing when there is no test script", async () => {
    await runAgentCli(["fix", "--project", project(true)]);
    expect(err.join("")).toContain('Test gate: "npm test" runs on the untouched project and again after the kept fixes (2 runs, at most 300s each)');
    err.length = 0;
    await runAgentCli(["fix", "--project", project(false)]);
    expect(err.join("")).not.toContain("Test gate");
    err.length = 0;
    await runAgentCli(["fix", "--no-test-gate", "--project", project(true)]);
    expect(err.join("")).not.toContain("Test gate");
  });

  test("the report of a fix run says what was not checked", async () => {
    const root = project(false);
    put(root, "src/server.ts", "import express from 'express';\nconst app = express();\napp.get('/u', (req, res) => {\n  fetch('https://example.com/u')\n    .then((r) => r.json())\n    .then((u) => res.json(u));\n});\n");
    expect(await runAgentCli(["fix", "--project", root, "--out", join(root, "..", "x.patch")])).toBe(0);
    const text = out.join("");
    expect(text).toContain("checked: audit ok, tsc skipped (no tsconfig.json), lint skipped (no lint script and no ESLint/Biome config), tests skipped (no test script in package.json)");
    expect(text).toContain("not checked: tests (no test script in package.json)");
    expect(text).not.toContain("[verified]");
    rmSync(join(root, "..", "x.patch"), { force: true });
  });
});

describe("run shows the layers per fix, in the terminal and in the report", () => {
  test("--dry-run: accepted fixes with checked / not checked lines, never 'verified'", async () => {
    const root = project(false);
    put(root, "package.json", JSON.stringify({ name: "p", version: "1.0.0" }, null, 2));
    put(root, ".nvmrc", "20\n");
    const report = join(root, "..", "run-report-vcli.md");
    expect(await runAgentCli(["run", "--dry-run", "--project", root, "--report", report])).toBe(0);
    const text = out.join("");
    expect(text).toContain("Accepted fixes: 1 (1 only checked by re-audit)");
    expect(text).toContain("only checked by re-audit: not type-checked, linted or tested");
    expect(text).toContain("      checked: audit ok, tsc skipped (no tsconfig.json)");
    expect(text).toContain("  not checked: tests (no test script in package.json) [1 of 1 fix]");
    expect(text).not.toMatch(/Verified fixes|\[verified\]/);
    const md = readFileSync(report, "utf-8");
    expect(md).toContain("Accepted fixes (not applied)");
    expect(md).toContain("  - checked: audit ok");
    expect(md).toContain("- Accepted fixes: 1 (1 only checked by re-audit); applied: 0");
    expect(md).toContain("- tests: not run (no test script in package.json)");
    rmSync(report, { force: true });
  });
});
