import { afterEach, describe, expect, test, vi } from "vitest";
import { parseArgs } from "../../../src/cli/args.js";
import { runCli } from "../../../src/cli/index.js";
import { MIN_MAX_LINES } from "../../../src/cli/text-report.js";

afterEach(() => vi.restoreAllMocks());

describe("--all, --max-lines and --quiet", () => {
  test("are off by default", () => {
    const options = parseArgs(["audit"]);
    expect(options.all).toBeUndefined();
    expect(options.quiet).toBeUndefined();
    expect(options.maxLines).toBeUndefined();
  });

  test("--quiet and -q turn quiet mode on", () => {
    expect(parseArgs(["--quiet"]).quiet).toBe(true);
    expect(parseArgs(["audit", "-q"]).quiet).toBe(true);
  });

  test("--max-lines takes a whole number and consumes it", () => {
    const options = parseArgs(["--max-lines", "40", "audit"]);
    expect(options.maxLines).toBe(40);
    expect(options.command).toBe("audit");
    expect(parseArgs(["--max-lines", String(MIN_MAX_LINES)]).maxLines).toBe(MIN_MAX_LINES);
  });

  test.each(["", "abc", "12.5", "-5", "9", "0", "1e3"])("--max-lines %j is rejected", (value) => {
    expect(() => parseArgs(["--max-lines", value])).toThrow(/Invalid --max-lines/);
  });

  test("--max-lines without a value is rejected", () => {
    expect(() => parseArgs(["--max-lines"])).toThrow(`Invalid --max-lines ''. Expected a whole number of at least ${MIN_MAX_LINES}.`);
  });

  test("--all cannot be combined with --max-lines, in either order", () => {
    expect(() => parseArgs(["--all", "--max-lines", "30"])).toThrow("--all lists everything and cannot be combined with --max-lines.");
    expect(() => parseArgs(["--max-lines", "30", "--all"])).toThrow(/cannot be combined/);
  });

  test("--quiet works with --all and with --max-lines", () => {
    expect(parseArgs(["--quiet", "--all"])).toMatchObject({ quiet: true, all: true });
    expect(parseArgs(["--quiet", "--max-lines", "20"])).toMatchObject({ quiet: true, maxLines: 20 });
  });

  test("the CLI reports a bad value as an error with exit code 1, before any audit runs", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await runCli(["--max-lines", "3"])).toBe(1);
    expect(await runCli(["--all", "--max-lines", "30"])).toBe(1);
    expect(error).toHaveBeenCalledWith("❌ Error:", expect.stringContaining("--max-lines"));
  });
});
