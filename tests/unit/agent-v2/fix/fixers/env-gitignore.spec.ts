import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { EnvGitignoreFixer, appendIgnoreEntries, trackStateOf } from "../../../../../src/agent-v2/fix/fixers/env-gitignore.js";
import { DEFAULT_FIXERS } from "../../../../../src/agent-v2/fix/registry.js";
import { formatFixReport } from "../../../../../src/agent-v2/fix/report.js";
import { runFixSession } from "../../../../../src/agent-v2/fix/session.js";
import { verifyFix } from "../../../../../src/agent-v2/fix/verify.js";
import { createPlan } from "../../../../../src/agent-v2/planner.js";
import { formatPlanText } from "../../../../../src/agent-v2/format.js";
import { put } from "../helpers.js";

// Assembled at run time so no secret-looking literal is committed.
const SECRET = ["sk", "live", "A1b2C3d4E5f6G7h8I9j0K1l2"].join("_");
const ENV = `STRIPE_SECRET_KEY=${SECRET}\n`;
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

function git(root: string, ...args: string[]): void {
  execFileSync("git", args, { cwd: root, stdio: "ignore" });
}

interface Setup {
  gitignore?: string;
  /** Files written before the first commit (so tracked), name -> content. */
  tracked?: Record<string, string>;
  /** Files written after it (so untracked), name -> content. */
  untracked?: Record<string, string>;
  repo?: boolean;
}

/** A small project, optionally a git repository, with env files tracked or not. */
function project(setup: Setup): string {
  const root = mkdtempSync(join(tmpdir(), "agent-v2-gitignore-"));
  roots.push(root);
  put(root, "package.json", JSON.stringify({ name: "gi", version: "1.0.0" }));
  if (setup.gitignore !== undefined) put(root, ".gitignore", setup.gitignore);
  for (const [name, content] of Object.entries(setup.tracked ?? {})) put(root, name, content);
  if (setup.repo !== false) {
    git(root, "init", "-q");
    git(root, "config", "user.name", "Test");
    git(root, "config", "user.email", "test@example.com");
    git(root, "config", "core.autocrlf", "false");
    git(root, "add", "-f", ".");
    git(root, "commit", "-q", "--allow-empty", "-m", "init");
  }
  for (const [name, content] of Object.entries(setup.untracked ?? {})) put(root, name, content);
  return root;
}

async function fix(root: string): Promise<Awaited<ReturnType<typeof runFixSession>>> {
  return runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS });
}

const gitignoreEdit = (result: Awaited<ReturnType<typeof runFixSession>>): string | undefined =>
  result.outcomes.find((o) => o.fix.fixClass === "env-gitignore")?.fix.edits.find((e) => e.file === ".gitignore")?.content;

describe("untracked env files are added to .gitignore", () => {
  const cases: ReadonlyArray<readonly [string, Setup, string]> = [
    ["no .gitignore: it is created", { untracked: { ".env": ENV } }, ".env\n"],
    ["a .env.local", { untracked: { ".env.local": ENV } }, ".env.local\n"],
    ["several files in one fix, sorted", { untracked: { ".env.local": ENV, ".env": ENV, ".env.production": ENV } }, ".env\n.env.local\n.env.production\n"],
    ["existing content with a final newline is kept", { gitignore: "node_modules\ndist\n", untracked: { ".env": ENV } }, "node_modules\ndist\n.env\n"],
    ["existing content without a final newline", { gitignore: "node_modules", untracked: { ".env": ENV } }, "node_modules\n.env\n"],
    ["CRLF line endings are kept", { gitignore: "node_modules\r\ndist\r\n", untracked: { ".env": ENV } }, "node_modules\r\ndist\r\n.env\r\n"],
    ["CRLF without a final newline", { gitignore: "node_modules\r\ndist", untracked: { ".env": ENV } }, "node_modules\r\ndist\r\n.env\r\n"],
    ["comments and blank lines are kept", { gitignore: "# deps\n\nnode_modules/\n\n", untracked: { ".env": ENV } }, "# deps\n\nnode_modules/\n\n.env\n"],
    ["an unrelated pattern does not count", { gitignore: ".env.example\n.envrc\n", untracked: { ".env": ENV } }, ".env.example\n.envrc\n.env\n"],
  ];
  test.each(cases)("%s", async (_name, setup, expected) => {
    const root = project(setup);
    const result = await fix(root);
    expect(gitignoreEdit(result)).toBe(expected);
    expect(result.outcomes.find((o) => o.fix.fixClass === "env-gitignore")?.status).toBe("verified");
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  test("the real project is not written in propose mode, and the patch holds only the .gitignore line", async () => {
    const root = project({ gitignore: "dist\n", untracked: { ".env": ENV } });
    const result = await fix(root);
    expect(readFileSync(join(root, ".gitignore"), "utf-8")).toBe("dist\n");
    expect(result.patch).toContain("+.env");
    expect(result.patch).not.toContain(SECRET);
  });

  test(".env.example and other templates are never touched or listed", async () => {
    const root = project({ untracked: { ".env": ENV, ".env.example": ENV, ".env.sample": ENV, ".env.template": ENV } });
    const result = await fix(root);
    expect(gitignoreEdit(result)).toBe(".env\n");
    expect(readFileSync(join(root, ".env.example"), "utf-8")).toBe(ENV);
  });

  test("it is idempotent: after the edit nothing is left to fix, and a second pass changes nothing", async () => {
    const root = project({ untracked: { ".env": ENV } });
    const first = await fix(root);
    writeFileSync(join(root, ".gitignore"), gitignoreEdit(first) ?? "");
    const second = await fix(root);
    expect(second.outcomes.filter((o) => o.fix.fixClass === "env-gitignore")).toHaveLength(0);
    expect(readFileSync(join(root, ".gitignore"), "utf-8")).toBe(".env\n");
  });
});

describe("what is left manual, with the reason", () => {
  test("a tracked .env stays manual with the git rm --cached and rotate advice, and the gate cannot let it through", async () => {
    const root = project({ tracked: { ".env": ENV } });
    const plan = await createPlan({ projectRoot: root });
    const step = plan.steps.find((s) => s.code === "CONFIG_EXPOSED_SECRET");
    expect(step?.fixClass).toBe("manual");
    const why = step?.reasons.join(" ") ?? "";
    expect(why).toContain("git rm --cached .env");
    expect(why).toContain("rotate");
    expect(why).toContain("history");

    const result = await fix(root);
    expect(result.outcomes.filter((o) => o.fix.fixClass === "env-gitignore")).toHaveLength(0);
    const report = formatFixReport(result);
    expect(report).toContain("git rm --cached .env");
    expect(report).not.toContain(SECRET);
    expect(formatPlanText(plan)).not.toContain(SECRET);
    expect(formatPlanText(plan)).toContain("git rm --cached .env");
    expect(existsSync(join(root, ".gitignore"))).toBe(false);
  });

  test("the verification gate alone WOULD accept the tracked case (its copy has no .git), which is why the fixer decides on the real project", async () => {
    const root = project({ tracked: { ".env": ENV } });
    const gateOnly = await verifyFix(root, { id: "x", fixClass: "env-gitignore", title: "t", resolves: [], edits: [{ file: ".gitignore", content: ".env\n" }], warnings: [], removesSecret: false });
    expect(gateOnly.accepted).toBe(true);
    const tracked = trackStateOf(root, ".env");
    expect(tracked).toBe("tracked");
    // Called as propose does inside the temp copy: the real root is given, so the answer is still "tracked".
    const results = new EnvGitignoreFixer().propose([{ rank: 1, issueId: "i", module: "config-guard", code: "CONFIG_EXPOSED_SECRET", severity: "warning", title: "t", fixClass: "env-gitignore", autoFixable: true, file: ".env", reasons: [] }], { projectRoot: mkdtempCopy(), originalRoot: root, choices: new Map() });
    expect(results[0]?.kind).toBe("skip");
  });

  test("a staged but uncommitted .env counts as tracked", async () => {
    const root = project({ untracked: { ".env": ENV } });
    git(root, "add", "-f", ".env");
    expect(trackStateOf(root, ".env")).toBe("tracked");
    const result = await fix(root);
    expect(result.outcomes.filter((o) => o.fix.fixClass === "env-gitignore")).toHaveLength(0);
  });

  test("a tracked env file in a sub folder gets the tracked advice, not the 'not in the root' reason", () => {
    const root = project({ tracked: { "scripts/.env": ENV } });
    const issue = { id: "i", module: "config-guard", code: "CONFIG_EXPOSED_SECRET", severity: "critical" as const, title: "t", message: "m", tags: [], file: "scripts/.env" };
    expect(new EnvGitignoreFixer().screen(issue, root, root)).toContain("git rm --cached scripts/.env");
  });

  test("a negation pattern leaves it manual", async () => {
    const root = project({ gitignore: "!.env\n", untracked: { ".env": ENV } });
    const plan = await createPlan({ projectRoot: root });
    const step = plan.steps.find((s) => s.code === "CONFIG_EXPOSED_SECRET");
    expect(step?.fixClass).toBe("manual");
    expect(step?.reasons.join(" ")).toContain("negation");
    expect((await fix(root)).outcomes.filter((o) => o.fix.fixClass === "env-gitignore")).toHaveLength(0);
  });

  test("a folder that is not a git repository stays manual", async () => {
    const root = project({ repo: false, untracked: { ".env": ENV } });
    expect(trackStateOf(root, ".env")).toBe("no-git");
    const plan = await createPlan({ projectRoot: root });
    const step = plan.steps.find((s) => s.code === "CONFIG_EXPOSED_SECRET");
    expect(step?.fixClass).toBe("manual");
    expect(step?.reasons.join(" ")).toContain("not a git repository");
  });

  test("one tracked and one untracked file: only the untracked one is added, the other keeps its advice", async () => {
    const root = project({ tracked: { ".env": ENV }, untracked: { ".env.local": ENV } });
    const result = await fix(root);
    expect(gitignoreEdit(result)).toBe(".env.local\n");
    expect(formatFixReport(result)).toContain("git rm --cached .env");
  });
});

describe("helpers", () => {
  const table: ReadonlyArray<readonly [string, string | undefined, string[], string]> = [
    ["empty", undefined, [".env"], ".env\n"],
    ["empty file", "", [".env"], ".env\n"],
    ["already listed", ".env\n", [".env"], ".env\n"],
    ["already listed anchored", "/.env\n", [".env"], "/.env\n"],
    ["already listed without newline, CRLF", "a\r\n.env", [".env"], "a\r\n.env"],
    ["duplicates in the request", "a\n", [".env", ".env"], "a\n.env\n"],
    ["second run on the result", "a\n.env\n", [".env"], "a\n.env\n"],
    ["no newline", "a", [".env", ".env.local"], "a\n.env\n.env.local\n"],
  ];
  test.each(table)("appendIgnoreEntries: %s", (_n, existing, names, expected) => {
    expect(appendIgnoreEntries(existing, names)).toBe(expected);
  });

  test("Windows spellings of the file name are normalised", () => {
    const root = project({ untracked: { ".env": ENV } });
    const issue = { id: "i", module: "config-guard", code: "CONFIG_EXPOSED_SECRET", severity: "warning" as const, title: "t", message: "m", tags: [] };
    const fixer = new EnvGitignoreFixer();
    expect(fixer.screen({ ...issue, file: ".\\.env" }, root, root)).toBeUndefined();
    expect(fixer.screen({ ...issue, file: ".env" }, root, root)).toBeUndefined();
    expect(fixer.screen({ ...issue, file: "sub\\.env" }, root, root)).toContain("not in the project root");
    expect(fixer.screen({ ...issue, file: "sub/.env.example" }, root, root)).toContain("not a local environment file");
    expect(fixer.screen({ ...issue, file: ".env.example" }, root, root)).toContain("not a local environment file");
    expect(fixer.screen({ ...issue }, root, root)).toBe("the issue names no file");
  });

  test("it handles only config-guard CONFIG_EXPOSED_SECRET", () => {
    const f = new EnvGitignoreFixer();
    const mk = (module: string, code: string) => ({ id: "i", module, code, severity: "warning" as const, title: "t", message: "m", tags: [] });
    expect(f.handles(mk("config-guard", "CONFIG_EXPOSED_SECRET"))).toBe(true);
    expect(f.handles(mk("config-guard", "CONFIG_TRACKED_ENV_FILE"))).toBe(false);
    expect(f.handles(mk("secret-guard", "CONFIG_EXPOSED_SECRET"))).toBe(false);
  });
});

function mkdtempCopy(): string {
  const dir = mkdtempSync(join(tmpdir(), "agent-v2-gitignore-copy-"));
  roots.push(dir);
  put(dir, ".env", ENV);
  return dir;
}
