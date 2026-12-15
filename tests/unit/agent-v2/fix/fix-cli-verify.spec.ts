import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { FIX_USAGE, LARGE_PROJECT_FILE_COUNT, largeProjectNotice, runFixCli } from "../../../../src/agent-v2/fix-cli.js";
import { badProject } from "./helpers.js";

let out = "";
let err = "";
const roots: string[] = [];

beforeEach(() => {
  out = "";
  err = "";
  vi.spyOn(process.stdout, "write").mockImplementation(((s: string | Uint8Array) => {
    out += String(s);
    return true;
  }) as never);
  vi.spyOn(process.stderr, "write").mockImplementation(((s: string | Uint8Array) => {
    err += String(s);
    return true;
  }) as never);
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

describe("fix --verify-cmd / --verify-timeout", () => {
  test("usage documents both flags", () => {
    expect(FIX_USAGE).toContain("--verify-cmd <command>");
    expect(FIX_USAGE).toContain("--verify-timeout <s>");
  });

  test.each([
    [["--verify-cmd"], "--verify-cmd needs"],
    [["--verify-cmd", ""], "--verify-cmd needs"],
    [["--verify-cmd", "   "], "--verify-cmd needs"],
    [["--verify-timeout"], "--verify-timeout needs"],
    [["--verify-timeout", "abc"], "--verify-timeout needs"],
    [["--verify-timeout", "0"], "--verify-timeout needs"],
    [["--verify-timeout", "-5"], "--verify-timeout needs"],
    [["--verify-timeout", ""], "--verify-timeout needs"],
    [["--verify-timeout", "Infinity"], "--verify-timeout needs"],
  ])("bad args %j exit 2", async (args, msg) => {
    expect(await runFixCli(args)).toBe(2);
    expect(err).toContain(msg);
    expect(err).toContain("Usage: muraqib-agent fix");
  });

  test("valid flags (repeated command, decimal timeout) are accepted", async () => {
    const root = badProject();
    roots.push(root);
    expect(await runFixCli(["--project", root, "--verify-cmd", "node -v", "--verify-cmd", "node -v", "--verify-timeout", "2.5"])).toBe(0);
    expect(out).toContain("No fixes were produced");
  });
});

describe("fix on a large project", () => {
  const SMALL_PROJECT_FILES = 3;
  const LARGE_PROJECT_FILES = LARGE_PROJECT_FILE_COUNT + 1;

  /** A project of `count` tiny source files in one folder. */
  function projectWith(count: number): string {
    const root = mkdtempSync(join(tmpdir(), "fix-large-"));
    roots.push(root);
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "package.json"), '{"name":"x","version":"1.0.0"}\n');
    Array.from({ length: count }, (_, index) => writeFileSync(join(root, "src", `f${index}.ts`), `export const v${index} = ${index};\n`));
    return root;
  }

  test("says nothing for a small project", () => {
    expect(largeProjectNotice(projectWith(SMALL_PROJECT_FILES))).toBeUndefined();
  });

  test("warns once, on stderr, for a project over the limit, and does not change what is done", async () => {
    const root = projectWith(LARGE_PROJECT_FILES);

    expect(largeProjectNotice(root)).toContain(`${LARGE_PROJECT_FILES} source files`);
    expect(await runFixCli(["--project", root, "--dry-run", "--max-fixes", "0", "--out", join(root, "out.patch")])).toBe(0);

    expect(err.match(/source files found/g)).toHaveLength(1);
    expect(out).not.toContain("source files found");
  });

  test("does not count a project at exactly the limit as large", () => {
    expect(largeProjectNotice(projectWith(LARGE_PROJECT_FILE_COUNT))).toBeUndefined();
  });
});
