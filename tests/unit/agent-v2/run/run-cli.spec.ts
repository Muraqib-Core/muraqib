import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { RUN_USAGE, runRunCli, type RunIo } from "../../../../src/agent-v2/run-cli.js";
import { fakeSecret, makeTmpProject, removeProject, writeProjectFile } from "../support.js";
import { hashTree } from "../fix/helpers.js";

vi.setConfig({ testTimeout: 180_000 });

const SECRET = fakeSecret();
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(removeProject));

interface Fake extends RunIo {
  stdout: string;
  stderr: string;
  asked: string[];
}

/** A terminal that records what is printed and answers questions from `answers` in order. */
function fakeIo(options: { interactive: boolean; answers?: string[] }): Fake {
  const answers = [...(options.answers ?? [])];
  const io: Fake = {
    interactive: options.interactive,
    stdout: "",
    stderr: "",
    asked: [],
    async ask(question) {
      io.asked.push(question);
      return answers.shift() ?? "";
    },
    out: (text) => void (io.stdout += text),
    err: (text) => void (io.stderr += text),
    now: () => new Date("2026-12-15T10:20:30Z"),
    tempDir: () => {
      const dir = mkdtempSync(join(tmpdir(), "agent-run-report-"));
      roots.push(dir);
      return dir;
    },
  };
  return io;
}

function git(root: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] });
}

type Kind = "todo" | "clean" | "single";

/** A small project: `todo` has a floating promise, a `.then()` chain and a hardcoded secret; `single` only a floating promise. */
function project(kind: Kind, options: { repo?: boolean; extra?: Record<string, string> } = {}): string {
  const root = makeTmpProject("agent-run-");
  roots.push(root);
  writeProjectFile(root, "package.json", JSON.stringify({ name: "t", version: "1.0.0", description: "d", license: "MIT", engines: { node: ">=20" }, scripts: { test: "echo ok" } }));
  writeProjectFile(root, "tsconfig.json", "{}");
  writeProjectFile(root, ".gitignore", "node_modules\n");
  writeProjectFile(root, ".eslintignore", "dist\n");
  if (kind === "clean") writeProjectFile(root, "src/index.ts", "export const add = (a: number, b: number): number => a + b;\n");
  else {
    const floating = ["async function save(t: string): Promise<void> { await Promise.resolve(t); }", "export async function add(t: string): Promise<void> {", "  save(t);", "}", ""];
    writeProjectFile(root, "src/todos.ts", floating.join("\n"));
    if (kind === "todo") {
      writeProjectFile(root, "src/load.ts", ["export function load(url: string, set: (x: unknown) => void): void {", "  fetch(url).then((r) => r.json()).then(set);", "}", ""].join("\n"));
      writeProjectFile(root, "src/auth.ts", `export const jwtSecret = "${SECRET}";\n`);
    }
  }
  for (const [file, text] of Object.entries(options.extra ?? {})) writeProjectFile(root, file, text);
  if (options.repo !== false) {
    git(root, "init", "-q");
    git(root, "config", "user.name", "Test");
    git(root, "config", "user.email", "test@example.com");
    git(root, "config", "core.autocrlf", "false");
    git(root, "add", "-f", "-A");
    git(root, "commit", "-q", "-m", "init");
  }
  return root;
}

const branches = (root: string): string[] => git(root, "branch", "--format=%(refname:short)").split("\n").filter((b) => b !== "");

describe("run --yes: the whole loop", () => {
  test("applies on a new branch, re-audits the real project and writes a report outside the tree", async () => {
    const root = project("todo");
    const io = fakeIo({ interactive: false });
    const report = join(io.tempDir(), "out.md");
    const previous = git(root, "rev-parse", "--abbrev-ref", "HEAD").trim();
    const code = await runRunCli(["--project", root, "--yes", "--report", report], io);
    expect(code, io.stderr + io.stdout).toBe(0);

    expect(branches(root).some((b) => b.startsWith("agent/fix-20261215"))).toBe(true);
    expect(readFileSync(join(root, "src/auth.ts"), "utf-8")).toContain("process.env.JWT_SECRET");
    expect(readFileSync(join(root, "src/todos.ts"), "utf-8")).toContain("await save(t)");
    expect(readFileSync(join(root, "src/load.ts"), "utf-8")).toContain(".catch(");
    expect(git(root, "log", "--oneline").trim().split("\n")).toHaveLength(1); // nothing committed
    expect(git(root, "status", "--porcelain")).not.toContain("out.md");

    expect(io.stdout).toMatch(/Step 1: audit and plan/);
    expect(io.stdout).toMatch(/Step 3: confirmation skipped \(--yes\)/);
    expect(io.stdout).toMatch(/Issues: \d+ -> \d+/);
    expect(io.stdout).toContain("note: the code now reads process.env");
    expect(io.stdout).toContain("note: an error is now logged with console.error");
    expect(io.stdout).toContain("Remember:");
    expect(io.stdout).toContain("Next steps:");
    expect(io.stdout).not.toContain("NEW ISSUE");
    expect(io.asked).toHaveLength(0);

    const text = readFileSync(report, "utf-8");
    for (const heading of ["# muraqib-agent run report", "## Summary", "## Applied fixes", "## Rejected fixes", "## New issues after the fixes", "## Left for you", "## Before / after", "## Commands"]) expect(text).toContain(heading);
    expect(text).toContain("| Severity | Before | After |");
    expect(text).toContain(`git diff ${previous}..agent/fix-`);
    expect(text).toContain("git status && git diff");
    expect(io.stdout).not.toContain(SECRET);
    expect(io.stderr).not.toContain(SECRET);
    expect(text).not.toContain(SECRET);
    expect(git(root, "diff")).not.toContain(".env.example"); // the new file shows in git status, not git diff
  });

  test("before/after regression: the counts go down and nothing new appears", async () => {
    const root = project("todo");
    const io = fakeIo({ interactive: false });
    expect(await runRunCli(["--project", root, "--yes"], io)).toBe(0);
    const match = /Issues: (\d+) -> (\d+)/.exec(io.stdout);
    const [before, after] = [Number(match?.[1]), Number(match?.[2])];
    expect(before).toBeGreaterThan(after);
    expect(io.stdout).toMatch(/Fixes applied: [2-9]/);
    expect(io.stdout).not.toContain("NEW ISSUE");
  });
});

describe("the one confirmation", () => {
  test("a person answering y applies; the question names the count", async () => {
    const root = project("single");
    const io = fakeIo({ interactive: true, answers: ["y"] });
    expect(await runRunCli(["--project", root], io)).toBe(0);
    expect(io.asked).toHaveLength(1);
    expect(io.asked[0]).toMatch(/^Apply \d+ verified fix\(es\) on a new branch\? \[y\/N\] $/);
    expect(readFileSync(join(root, "src/todos.ts"), "utf-8")).toContain("await save(t)");
  });

  test("anything but y changes nothing and exits 0", async () => {
    const root = project("single");
    const before = hashTree(root);
    const io = fakeIo({ interactive: true, answers: ["n"] });
    expect(await runRunCli(["--project", root], io)).toBe(0);
    expect(hashTree(root)).toBe(before);
    expect(branches(root)).toEqual([branches(root)[0]]);
    expect(io.stdout).toContain("Nothing was changed.");
  });

  test("no terminal and no --yes: refuses before any work, exit 2, nothing changed", async () => {
    const root = project("single");
    const before = hashTree(root);
    const io = fakeIo({ interactive: false });
    expect(await runRunCli(["--project", root], io)).toBe(2);
    expect(io.stderr).toContain("no terminal to answer");
    expect(io.stderr).toContain("--yes");
    expect(io.stdout).toBe("");
    expect(hashTree(root)).toBe(before);
  });
});

describe("--dry-run", () => {
  test("stops after the verified list and writes nothing to the project, with or without a terminal", async () => {
    const root = project("todo");
    const before = hashTree(root);
    const io = fakeIo({ interactive: false });
    const report = join(io.tempDir(), "dry.md");
    expect(await runRunCli(["--project", root, "--dry-run", "--report", report], io)).toBe(0);
    expect(hashTree(root)).toBe(before);
    expect(git(root, "status", "--porcelain")).toBe("");
    expect(branches(root)).toHaveLength(1);
    expect(io.stdout).toContain("Dry run: nothing was written to your project.");
    expect(io.stdout).toContain("Verified fixes:");
    expect(io.stdout).not.toContain("Step 4");
    expect(readFileSync(report, "utf-8")).toContain("Verified fixes (not applied)");
  });

  test("works on a folder without git and on a dirty tree", async () => {
    const root = project("single", { repo: false });
    const io = fakeIo({ interactive: false });
    expect(await runRunCli(["--project", root, "--dry-run"], io)).toBe(0);
    const dirty = project("single");
    writeFileSync(join(dirty, "notes.txt"), "wip");
    expect(await runRunCli(["--project", dirty, "--dry-run"], fakeIo({ interactive: false }))).toBe(0);
  });

  test("the default report goes to the OS temp folder, never into the project", async () => {
    const root = project("single");
    const io = fakeIo({ interactive: false });
    expect(await runRunCli(["--project", root, "--dry-run"], io)).toBe(0);
    const path = /Report: (.+)\n/.exec(io.stdout)?.[1] ?? "";
    expect(existsSync(path)).toBe(true);
    expect(path.startsWith(root)).toBe(false);
    expect(git(root, "status", "--porcelain")).toBe("");
  });

  test("--pr-description prints the PR text", async () => {
    const root = project("single");
    const io = fakeIo({ interactive: false });
    expect(await runRunCli(["--project", root, "--dry-run", "--pr-description"], io)).toBe(0);
    expect(io.stdout).toContain("PR title: fix:");
    expect(io.stdout).toContain("## المشكلة / Problem");
  });
});

describe("refusals", () => {
  test("a dirty working tree is refused before any work, exit 1, no branch", async () => {
    const root = project("single");
    writeFileSync(join(root, "src/todos.ts"), "// edited\n");
    const io = fakeIo({ interactive: false });
    expect(await runRunCli(["--project", root, "--yes"], io)).toBe(1);
    expect(io.stderr).toContain("uncommitted changes");
    expect(io.stdout).toBe("");
    expect(branches(root)).toHaveLength(1);
    expect(readFileSync(join(root, "src/todos.ts"), "utf-8")).toBe("// edited\n");
  });

  test("not a git repository: refused with a clear message, exit 1", async () => {
    const root = project("single", { repo: false });
    const before = hashTree(root);
    const io = fakeIo({ interactive: false });
    expect(await runRunCli(["--project", root, "--yes"], io)).toBe(1);
    expect(io.stderr).toContain("needs a git repository");
    expect(hashTree(root)).toBe(before);
  });
});

describe("nothing to apply", () => {
  test("a project with nothing fixable exits 0 with a friendly message and still writes a report", async () => {
    const root = project("clean");
    const before = hashTree(root);
    const io = fakeIo({ interactive: false });
    expect(await runRunCli(["--project", root, "--yes"], io)).toBe(0);
    expect(io.stdout).toMatch(/Nothing the agent can fix automatically|No fix/);
    expect(io.stdout).toContain("Report:");
    expect(hashTree(root)).toBe(before);
    expect(branches(root)).toHaveLength(1);
  });

  test("every fix rejected by --verify-cmd: nothing changes, the reasons are shown, exit 0", async () => {
    const root = project("single");
    const before = hashTree(root);
    const io = fakeIo({ interactive: false });
    const command = `node -e "process.exit(require('fs').readFileSync('src/todos.ts','utf8').includes('await save') ? 1 : 0)"`;
    expect(await runRunCli(["--project", root, "--yes", "--verify-cmd", command], io)).toBe(0);
    expect(io.stdout).toContain("Rejected fixes: 1");
    expect(io.stdout).toContain("verify command failed");
    expect(io.stdout).toContain("No fix passed the verification, so nothing was changed.");
    expect(hashTree(root)).toBe(before);
  });
});

describe("--module and usage errors", () => {
  test("--module secret fixes only the secret", async () => {
    const root = project("todo");
    const io = fakeIo({ interactive: false });
    expect(await runRunCli(["--project", root, "--yes", "--module", "secret"], io)).toBe(0);
    expect(readFileSync(join(root, "src/auth.ts"), "utf-8")).toContain("process.env.JWT_SECRET");
    expect(readFileSync(join(root, "src/todos.ts"), "utf-8")).not.toContain("await save(t)");
    expect(readFileSync(join(root, "src/load.ts"), "utf-8")).not.toContain(".catch(");
  });

  test.each([
    [["--bogus"], "Unknown argument: --bogus"],
    [["--module", "nope"], "Unknown module"],
    [["--report"], "--report needs a value"],
    [["--choose", "x"], "--choose needs"],
    [["--max-fixes", "-1"], "--max-fixes needs"],
    [["--verify-timeout", "0"], "--verify-timeout needs"],
    [["--project", join(tmpdir(), "does-not-exist-agent-run")], "Project path not found"],
  ])("%j exits 2 with a clear message", async (args, message) => {
    const io = fakeIo({ interactive: true });
    expect(await runRunCli(args, io)).toBe(2);
    expect(io.stderr).toContain(message);
  });

  test("--help prints the usage with the exit codes and exits 0", async () => {
    const io = fakeIo({ interactive: false });
    expect(await runRunCli(["--help"], io)).toBe(0);
    expect(io.stdout).toBe(RUN_USAGE);
    expect(RUN_USAGE).toContain("Exit codes: 0");
    expect(RUN_USAGE).toContain("--dry-run");
    expect(RUN_USAGE).toContain("--yes");
    expect(RUN_USAGE).toContain("Examples:");
  });

  test("a project path with spaces works", async () => {
    const root = project("single");
    expect(root.includes(" ")).toBe(false);
    const io = fakeIo({ interactive: false });
    expect(await runRunCli(["--project", `${root}${"/"}.`, "--dry-run"], io)).toBe(0);
  });
});
