import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const question = vi.fn();
vi.mock("node:readline/promises", () => ({
  createInterface: (): unknown => ({ question: (q: string): unknown => question(q), close: (): void => undefined }),
}));

import { createFixBranch, insideProject } from "../../../../src/agent-v2/fix/apply.js";
import { runFixCli } from "../../../../src/agent-v2/fix-cli.js";
import { badProject } from "./helpers.js";

vi.setConfig({ testTimeout: 120_000 });

let out = "";
let err = "";
const roots: string[] = [];
const ttyDescriptor = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf-8" });
}
const ASYNC_BAD = "async function f(){}\nasync function g(){\n  f();\n}\n";

function gitProject(): string {
  const root = badProject();
  roots.push(root);
  writeFileSync(join(root, "src/a.ts"), ASYNC_BAD);
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "init");
  return root;
}
const status = (root: string): string => git(root, "status", "--porcelain").trim();
const patchPathFrom = (text: string): string => /Patch written to (.+?) \(apply with/.exec(text)?.[1] ?? "";

beforeEach(() => {
  out = "";
  err = "";
  question.mockReset();
  vi.spyOn(process.stdout, "write").mockImplementation(((s: string | Uint8Array) => ((out += String(s)), true)) as never);
  vi.spyOn(process.stderr, "write").mockImplementation(((s: string | Uint8Array) => ((err += String(s)), true)) as never);
  Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  if (ttyDescriptor === undefined) Reflect.deleteProperty(process.stdin, "isTTY");
  else Object.defineProperty(process.stdin, "isTTY", ttyDescriptor);
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

describe("fix, then fix --apply, from inside the project (the flow that used to fail)", () => {
  test("the dry run leaves the working tree clean, and --apply starts right after it", async () => {
    const root = gitProject();
    vi.spyOn(process, "cwd").mockReturnValue(root);

    expect(await runFixCli([])).toBe(0);
    const patch = patchPathFrom(out);
    expect(patch).not.toBe("");
    expect(existsSync(patch)).toBe(true);
    expect(resolve(patch).startsWith(resolve(tmpdir()))).toBe(true);
    expect(resolve(patch).startsWith(resolve(root))).toBe(false);
    expect(readFileSync(patch, "utf-8")).toContain("await f()");
    expect(status(root)).toBe("");
    rmSync(dirname(patch), { recursive: true, force: true });

    out = "";
    question.mockResolvedValue("y");
    expect(await runFixCli(["--apply"])).toBe(0);
    expect(err).not.toContain("uncommitted");
    expect(out).toContain("[applied]");
    expect(git(root, "rev-parse", "--abbrev-ref", "HEAD").trim()).toMatch(/^agent\/fix-/);
    expect(readFileSync(join(root, "src/a.ts"), "utf-8")).toContain("await f()");
  });

  test("two dry runs in a row never collide and never touch the project", async () => {
    const root = gitProject();
    vi.spyOn(process, "cwd").mockReturnValue(root);
    await runFixCli([]);
    const first = patchPathFrom(out);
    out = "";
    await runFixCli([]);
    const second = patchPathFrom(out);
    expect(first).not.toBe(second);
    expect(status(root)).toBe("");
    for (const p of [first, second]) rmSync(dirname(p), { recursive: true, force: true });
  });

  test("a patch from an older version left in the project root does not block --apply", async () => {
    const root = gitProject();
    writeFileSync(join(root, "muraqib-agent.patch"), "left over by an older version\n");
    question.mockResolvedValue("n");
    expect(await runFixCli(["--apply", "--project", root])).toBe(0);
    expect(err).not.toContain("uncommitted");
    expect(out).toContain("[declined]");
  });

  test("--out inside the project is written where asked, and the same --out does not block --apply", async () => {
    const root = gitProject();
    const mine = join(root, "my-fixes.patch");
    expect(await runFixCli(["--project", root, "--out", mine])).toBe(0);
    expect(existsSync(mine)).toBe(true);
    expect(status(root)).toContain("my-fixes.patch");
    question.mockResolvedValue("n");
    expect(await runFixCli(["--apply", "--project", root, "--out", mine])).toBe(0);
    expect(err).not.toContain("uncommitted");
  });

  test("without --out, an unrelated untracked file still blocks --apply, and the message names it", async () => {
    const root = gitProject();
    writeFileSync(join(root, "notes.txt"), "mine");
    expect(await runFixCli(["--apply", "--project", root])).toBe(2);
    expect(err).toContain("uncommitted changes (notes.txt)");
    expect(question).not.toHaveBeenCalled();
  });
});

describe("createFixBranch and the agent's own files", () => {
  test("a modified or tracked file named like the old patch is the user's, and still blocks", () => {
    const root = gitProject();
    writeFileSync(join(root, "muraqib-agent.patch"), "tracked\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "track it");
    writeFileSync(join(root, "muraqib-agent.patch"), "edited by the user\n");
    const result = createFixBranch(root);
    expect(result.ok).toBe(false);
  });

  test("only the named own file is ignored, not a second untracked file", () => {
    const root = gitProject();
    writeFileSync(join(root, "mine.patch"), "x");
    writeFileSync(join(root, "other.txt"), "y");
    const blocked = createFixBranch(root, new Date(), ["mine.patch"]);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toContain("other.txt");
    rmSync(join(root, "other.txt"));
    expect(createFixBranch(root, new Date(), ["mine.patch"]).ok).toBe(true);
  });

  test("the reason lists at most three paths and counts the rest", () => {
    const root = gitProject();
    for (const name of ["a1.txt", "a2.txt", "a3.txt", "a4.txt", "a5.txt"]) writeFileSync(join(root, name), "x");
    const result = createFixBranch(root);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("(a1.txt, a2.txt, a3.txt, +2 more)");
  });

  test("a file name with a space or a non-ASCII letter is matched without git's quoting", () => {
    const root = gitProject();
    writeFileSync(join(root, "my fixes ü.patch"), "x");
    expect(createFixBranch(root, new Date(), ["my fixes ü.patch"]).ok).toBe(true);
  });
});

describe("insideProject", () => {
  test("posix: inside, nested, outside and the root itself", () => {
    expect(insideProject("/p/app", "/p/app/fix.patch", path.posix)).toBe("fix.patch");
    expect(insideProject("/p/app", "out/fix.patch", path.posix)).toBe("out/fix.patch");
    expect(insideProject("/p/app", "/tmp/fix.patch", path.posix)).toBeUndefined();
    expect(insideProject("/p/app", "../fix.patch", path.posix)).toBeUndefined();
    expect(insideProject("/p/app", "/p/app", path.posix)).toBeUndefined();
  });

  test("Windows paths: backslashes become / (what git prints), another drive is outside", () => {
    expect(insideProject("C:\\work\\app", "C:\\work\\app\\fix.patch", path.win32)).toBe("fix.patch");
    expect(insideProject("C:\\work\\app", "C:\\work\\app\\out\\fix.patch", path.win32)).toBe("out/fix.patch");
    expect(insideProject("C:\\work\\app", "D:\\tmp\\fix.patch", path.win32)).toBeUndefined();
    expect(insideProject("C:\\work\\app", "C:\\Users\\me\\AppData\\Local\\Temp\\muraqib-agent-x\\fix.patch", path.win32)).toBeUndefined();
  });
});
