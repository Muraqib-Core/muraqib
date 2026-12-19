import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { workflowRun } = vi.hoisted(() => ({ workflowRun: vi.fn() }));
// Only the legacy workflow runner is replaced; the real argument checks and the real guards run.
vi.mock("../../../src/cli/audit-cli.js", () => ({ run: workflowRun }));

import { KNOWN_FLAGS, assertKnownArguments, expandInlineValues } from "../../../src/cli/args.js";
import { runCli } from "../../../src/cli/index.js";
import { CLI_FLAGS } from "../../../src/shared/constants.js";
import { EXIT_USAGE, UsageError } from "../../../src/shared/usage-error.js";

let dir: string;
let stdout: string[];
let stderr: string[];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-unknown-args-"));
  fs.writeFileSync(path.join(dir, "package.json"), '{"name":"x","version":"1.0.0"}\n');
  // An unawaited promise gives async-guard a warning (not an error), so `--fail-on-warning` has something to fail on.
  fs.writeFileSync(path.join(dir, "a.ts"), "export function run(): void {\n  const p = new Promise<void>(() => {});\n  p.then(() => 1);\n}\n");
  workflowRun.mockReset();
  stdout = [];
  stderr = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    stdout.push(args.map(String).join(" "));
  });
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    stderr.push(args.map(String).join(" "));
  });
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    stdout.push(String(chunk));
    return true;
  });
  // `--help` and `--version` end the process; the stub lets the test read the exit code instead.
  vi.spyOn(process, "exit").mockImplementation((() => undefined) as unknown as typeof process.exit);
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

function usageError(args: string[]): UsageError {
  try {
    assertKnownArguments(args);
  } catch (error: unknown) {
    if (error instanceof UsageError) return error;
    throw error;
  }
  throw new Error("expected a UsageError");
}

describe("unknown option or command", () => {
  test("an unknown option exits 2 and names it on stderr, without running the audit", async () => {
    const code = await runCli(["audit", "-p", dir, "--no-interactive", "--bogus-flag"]);
    expect(code).toBe(EXIT_USAGE);
    expect(EXIT_USAGE).toBe(2);
    expect(stderr.join("\n")).toContain("Unknown argument: --bogus-flag");
    expect(stderr.join("\n")).toContain("muraqib --help");
    expect(stdout.join("\n")).not.toContain("Muraqib Audit Report");
  });

  test("a mistyped --fail-on-warning exits 2 instead of silently passing, and suggests the right one", async () => {
    const code = await runCli(["audit", "-p", dir, "--no-interactive", "--fail-on-warnning"]);
    expect(code).toBe(2);
    expect(stderr.join("\n")).toContain("Unknown argument: --fail-on-warnning");
    expect(stderr.join("\n")).toContain("Did you mean --fail-on-warning?");
  });

  test("an unknown command exits 2 and names it", async () => {
    const code = await runCli(["bogus", "-p", dir]);
    expect(code).toBe(2);
    expect(stderr.join("\n")).toContain("Unknown command: bogus");
    expect(stderr.join("\n")).toContain("muraqib --help");
  });

  test("a typo of a command gets a suggestion, a far-off word does not", () => {
    expect(usageError(["audti"]).message).toContain("Did you mean audit?");
    expect(usageError(["bogus"]).message).not.toContain("Did you mean");
    expect(usageError(["--zzzzzz"]).message).not.toContain("Did you mean");
  });

  test("an unknown option next to a workflow flag is still rejected, and the workflow runner does not start", async () => {
    const code = await runCli(["audit", "--silent", "--bogus"]);
    expect(code).toBe(2);
    expect(workflowRun).not.toHaveBeenCalled();
  });

  test("image, runtime and hook are only commands as the first argument", () => {
    expect(usageError(["-p", ".", "image"]).message).toContain("'image' must be the first argument");
  });

  test("unknown options of the scan-layer commands exit 2 too", async () => {
    for (const args of [["resolve", "--bogus"], ["image", "--bogus"], ["runtime", "--bogus"]]) {
      stderr = [];
      expect(await runCli(args)).toBe(2);
      expect(stderr.join("\n")).toContain("Unknown argument: --bogus");
    }
  });

  test("a stray word after a scan-layer command exits 2", async () => {
    expect(await runCli(["resolve", "extra"])).toBe(2);
    expect(stderr.join("\n")).toContain("Unknown command: extra");
  });
});

describe("accepted arguments keep working", () => {
  test("--fail-on-warning still exits 1 on a warning, and 0 without it", async () => {
    expect(await runCli(["audit", "-p", dir, "--no-interactive", "--modules", "async", "--json"])).toBe(0);
    stdout = [];
    expect(await runCli(["audit", "-p", dir, "--no-interactive", "--modules", "async", "--json", "--fail-on-warning"])).toBe(1);
    expect(stderr).toEqual([]);
  });

  test("--format=json is the same as --format json", async () => {
    // exit 0 or 1 depends on what config-guard finds in the temp project; what matters is that it is not 2 and the output is JSON
    expect(await runCli(["audit", "-p", dir, "--no-interactive", "--modules", "config", "--format=json"])).not.toBe(2);
    const text = stdout.join("\n");
    expect(() => JSON.parse(text.slice(text.indexOf("{")))).not.toThrow();
  });

  test("a value is never taken for a command, with a space or an equals sign", () => {
    expect(() => assertKnownArguments(["audit", "--project", "somewhere-else", "-m", "config", "--env", "prod"])).not.toThrow();
    expect(() => assertKnownArguments(expandInlineValues(["audit", "--project=somewhere-else", "--modules=config", "--env=prod"]))).not.toThrow();
  });

  test("global flags are accepted before and after the command", () => {
    expect(() => assertKnownArguments(["-p", ".", "--json", "audit", "--osv"])).not.toThrow();
    expect(() => assertKnownArguments(["-p", ".", "resolve", "--osv"])).not.toThrow();
    expect(() => assertKnownArguments(["audit", "-p", ".", "--json", "--osv"])).not.toThrow();
  });

  test("no argument, aliases, empty arguments and a directory are accepted", () => {
    expect(() => assertKnownArguments([])).not.toThrow();
    expect(() => assertKnownArguments(["-i", "-v", "-f", "json", "-o", "r.json", "-m", "memory", "-e", "build"])).not.toThrow();
    expect(() => assertKnownArguments(["audit", ""])).not.toThrow();
    expect(() => assertKnownArguments(["audit", dir])).not.toThrow();
  });

  test("a positional directory still only warns", async () => {
    const code = await runCli([dir, "--no-interactive", "--modules", "config", "--json"]);
    expect(code).toBe(0);
    expect(stderr.join("\n")).toContain("Ignoring");
  });

  test("workflow flags are accepted, and reach the workflow runner, also as --flag=value", async () => {
    await runCli(["audit", "--silent", "--safe", "--upgrade", "--skip-env", "--url=http://localhost:3000", "--security-url", "http://localhost:3000"]);
    expect(workflowRun).toHaveBeenCalledOnce();
  });

  test("every flag the CLI knows is accepted", () => {
    for (const flag of KNOWN_FLAGS) expect(() => assertKnownArguments([flag]), flag).not.toThrow();
    for (const flag of Object.values(CLI_FLAGS)) expect(KNOWN_FLAGS, flag).toContain(flag);
  });

  test("the flags that scripts, workflows and docs pass to muraqib are all known", () => {
    const used = [
      ["audit", "--no-interactive"], ["audit", "--report", "-o", "out.md"], ["audit", "--fail-on-warning"],
      ["audit", "--project", ".", "--no-interactive", "--format", "json", "--output", "o.json"],
      ["audit", "--osv"], ["audit", "--docker"], ["audit", "--ai-advisory"], ["audit", "--all"], ["audit", "-i"],
      ["audit", "--modules", "memory,config", "--skip-modules", "secret-guard"], ["audit", "--engine", "zod", "-e", "prod"],
      ["audit", "--url", "http://localhost:3000", "--security-url", "http://localhost:3000", "--silent"],
      ["agent", "-p", ".", "--osv", "--max-issues", "50"], ["context"], ["tool-schema"],
      ["-p", "./my-app", "resolve"],
      ["--version"], ["--help"],
    ];
    for (const args of used) expect(() => assertKnownArguments(args), args.join(" ")).not.toThrow();
  });
});

describe("help and version are unchanged", () => {
  test.each([["--help"], ["-h"], ["audit", "--help"], ["audit", "--fail-on-warning", "-h"]])("%s prints the help", async (...args) => {
    expect(await runCli(args.length > 0 ? args : [])).toBeDefined();
    expect(stdout.join("\n")).toContain("Muraqib Core CLI - Help");
    expect(stderr).toEqual([]);
  });

  test.each([["--version"], ["audit", "--version"]])("%s prints the version", async (...args) => {
    await runCli(args);
    expect(stdout.join("\n")).toMatch(/^Muraqib Core v\d+\.\d+\.\d+/m);
    expect(stderr).toEqual([]);
  });

  test("an option after --help does not turn the help into an error", () => {
    expect(() => assertKnownArguments(["--help", "--bogus"])).not.toThrow();
  });
});
