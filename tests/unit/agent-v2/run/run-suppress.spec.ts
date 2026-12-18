import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { runRunCli, type RunIo } from "../../../../src/agent-v2/run-cli.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../support.js";

vi.setConfig({ testTimeout: 180_000 });

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(removeProject));

interface Fake extends RunIo {
  stdout: string;
  stderr: string;
  asked: string[];
}

function fakeIo(interactive: boolean, answers: string[] = []): Fake {
  const queue = [...answers];
  const io: Fake = {
    interactive,
    stdout: "",
    stderr: "",
    asked: [],
    async ask(question) {
      io.asked.push(question);
      return queue.shift() ?? "";
    },
    out: (text) => void (io.stdout += text),
    err: (text) => void (io.stderr += text),
    now: () => new Date("2026-12-15T10:20:30Z"),
    tempDir: () => {
      const dir = mkdtempSync(join(tmpdir(), "agent-run-suppress-"));
      roots.push(dir);
      return dir;
    },
  };
  return io;
}

const git = (root: string, ...args: string[]): string => execFileSync("git", args, { cwd: root, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] });
const ROUTES = "export const routes = {\n  RESET_PASSWORD: 'reset-password',\n};\n";

function project(): string {
  const root = makeTmpProject("agent-run-suppress-");
  roots.push(root);
  writeProjectFile(root, "package.json", JSON.stringify({ name: "t", version: "1.0.0", description: "d", license: "MIT", engines: { node: ">=20" }, scripts: { test: "echo ok" } }));
  writeProjectFile(root, "tsconfig.json", "{}");
  writeProjectFile(root, ".gitignore", "node_modules\n");
  writeProjectFile(root, ".eslintignore", "dist\n");
  writeProjectFile(root, "src/routes.ts", ROUTES);
  git(root, "init", "-q");
  git(root, "config", "user.name", "Test");
  git(root, "config", "user.email", "test@example.com");
  git(root, "config", "core.autocrlf", "false");
  git(root, "add", "-f", "-A");
  git(root, "commit", "-q", "-m", "init");
  return root;
}

describe("run --offer-ignore-secret", () => {
  test("--dry-run lists the suppression apart from the fixes and writes nothing", async () => {
    const root = project();
    const io = fakeIo(false);
    expect(await runRunCli(["--project", root, "--dry-run", "--offer-ignore-secret"], io)).toBe(0);
    expect(io.stdout).toContain("Could be hidden with muraqib-ignore-secret (NOT fixes");
    expect(readFileSync(join(root, "src/routes.ts"), "utf-8")).toBe(ROUTES);
  });

  test("--yes never answers the suppression question: nothing is hidden and it says why", async () => {
    const root = project();
    const io = fakeIo(false);
    const code = await runRunCli(["--project", root, "--yes", "--offer-ignore-secret"], io);
    expect(code, io.stderr + io.stdout).toBe(0);
    expect(readFileSync(join(root, "src/routes.ts"), "utf-8")).toBe(ROUTES);
    expect(io.asked).toEqual([]);
    expect(io.stdout).not.toContain("SUPPRESSED");
    expect(io.stdout).toContain("--yes does not give it");
  });

  test("without the flag nothing is offered at all", async () => {
    const root = project();
    const io = fakeIo(false);
    await runRunCli(["--project", root, "--dry-run"], io);
    expect(io.stdout).not.toContain("muraqib-ignore-secret");
  });

  test("an explicit y at a terminal hides it, and the output keeps hidden apart from fixed", async () => {
    const root = project();
    const io = fakeIo(true, ["y", "y"]);
    const report = join(io.tempDir(), "r.md");
    const code = await runRunCli(["--project", root, "--offer-ignore-secret", "--report", report], io);
    expect(code, io.stderr + io.stdout).toBe(0);
    expect(io.asked[0]).toContain("You will then be asked about each of 1 suppression(s)");
    expect(io.asked[1]).toContain("it is NOT fixed");
    expect(readFileSync(join(root, "src/routes.ts"), "utf-8")).toContain("// muraqib-ignore-secret");
    expect(io.stdout).toContain("SUPPRESSED, not fixed");
    expect(io.stdout).toContain("Fixes applied: 0 of 0 verified");
    expect(io.stdout).toContain("Hidden: 1 finding suppressed with muraqib-ignore-secret (not fixed)");
    expect(io.stdout).toMatch(/\[1 fewer: 0 from fixes, 1 hidden by suppression, not fixed\]/);
    const text = readFileSync(report, "utf-8");
    expect(text).toContain("## Suppressed with muraqib-ignore-secret (not fixed)");
    expect(text).toContain("- Hidden: 1 finding suppressed with muraqib-ignore-secret (not fixed)");
    expect(git(root, "log", "--oneline").trim().split("\n")).toHaveLength(1);
  });

  test("an answer other than y leaves the file alone", async () => {
    const root = project();
    const io = fakeIo(true, ["y", "n"]);
    await runRunCli(["--project", root, "--offer-ignore-secret"], io);
    expect(readFileSync(join(root, "src/routes.ts"), "utf-8")).toBe(ROUTES);
    expect(io.stdout).toContain("Hidden: 0 findings suppressed with muraqib-ignore-secret (not fixed)");
  });
});
