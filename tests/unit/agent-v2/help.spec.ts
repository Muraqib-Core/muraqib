import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { runAgentCli } from "../../../src/agent-v2/cli.js";

let out: string[];
let err: string[];

beforeEach(() => {
  out = [];
  err = [];
  vi.spyOn(process.stdout, "write").mockImplementation((c: string | Uint8Array) => (out.push(String(c)), true));
  vi.spyOn(process.stderr, "write").mockImplementation((c: string | Uint8Array) => (err.push(String(c)), true));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("--help of every command", () => {
  test.each([
    [["plan", "--help"], "muraqib-agent plan"],
    [["plan", "-h"], "muraqib-agent plan"],
    [["fix", "--help"], "Usage: muraqib-agent fix"],
    [["fix", "-h"], "Usage: muraqib-agent fix"],
    [["pr-description", "--help"], "Usage: muraqib-agent pr-description"],
    [["pr-description", "-h"], "Usage: muraqib-agent pr-description"],
    [["eval", "--help"], "Usage: muraqib-agent eval"],
    [["eval", "-h"], "Usage: muraqib-agent eval"],
  ])("%j prints its usage, exits 0 and complains about nothing", async (args, expected) => {
    expect(await runAgentCli(args)).toBe(0);
    expect(out.join("")).toContain(expected);
    expect(err.join("")).toBe("");
    expect(out.join("")).not.toContain("Unknown argument");
  });

  test("--help wins over other flags, even invalid ones", async () => {
    expect(await runAgentCli(["plan", "--bogus", "--help"])).toBe(0);
    expect(err.join("")).toBe("");
  });

  test("the top-level help lists every command", async () => {
    expect(await runAgentCli(["--help"])).toBe(0);
    const text = out.join("");
    for (const command of ["plan", "fix", "pr-description", "eval"]) expect(text).toContain(`muraqib-agent ${command}`);
  });

  test("the eval help no longer claims a number of projects", async () => {
    await runAgentCli(["eval", "--help"]);
    expect(out.join("")).not.toMatch(/three|four|\b3\b|\b4\b/i);
  });

  test("--verify-cmd and --verify-timeout are documented where they apply (fix and pr-description)", async () => {
    for (const command of ["fix", "pr-description"]) {
      out.length = 0;
      await runAgentCli([command, "--help"]);
      expect(out.join("")).toContain("--verify-cmd");
      expect(out.join("")).toContain("--verify-timeout");
    }
    out.length = 0;
    await runAgentCli(["plan", "--help"]);
    expect(out.join("")).not.toContain("--verify-cmd");
  });
});

describe("pr-description verify flags", () => {
  test.each([
    [["pr-description", "--verify-cmd"], "--verify-cmd needs a non-empty command"],
    [["pr-description", "--verify-cmd", "  "], "--verify-cmd needs a non-empty command"],
    [["pr-description", "--verify-timeout", "0"], "--verify-timeout needs a number of seconds"],
    [["pr-description", "--verify-timeout", "abc"], "--verify-timeout needs a number of seconds"],
  ])("%j exits 2", async (args, message) => {
    expect(await runAgentCli(args)).toBe(2);
    expect(err.join("")).toContain(message);
  });
});
