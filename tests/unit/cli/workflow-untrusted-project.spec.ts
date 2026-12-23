import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { run } from "../../../src/cli/audit-cli.js";

// loadEnv leaves defaults for these behind, which would then count as the real environment in the next test
const DEFAULTED_KEYS = ["PORT", "STATIC_ASSETS_CACHE_MAX_AGE", "ENABLE_SERVER_COMPRESSION"];
const PROJECT_KEYS = ["NODE_OPTIONS", "HTTPS_PROXY", "NODE_TLS_REJECT_UNAUTHORIZED", "MURAQIB_PROBE_MARKER", "DATABASE_URL", "PATH"];
const QUIET_FLAGS = ["--skip-memory", "--silent"];

describe("workflow runner on an untrusted project", () => {
  const originalArgv = process.argv;
  const originalEnv = { ...process.env };
  let dir = "";
  let out: string[] = [];
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-untrusted-"));
    out = [];
    for (const key of ["DATABASE_URL", ...DEFAULTED_KEYS]) delete process.env[key];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => {
      out.push(a.join(" "));
    });
    vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in tests"));
  });

  afterEach(() => {
    process.argv = originalArgv;
    for (const key of [...PROJECT_KEYS, ...DEFAULTED_KEYS]) {
      if (originalEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnv[key];
    }
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const audit = (...args: string[]): ReturnType<typeof run> => {
    process.argv = ["node", "muraqib", ...args];
    return run();
  };

  test("never copies the project's .env into process.env", async () => {
    fs.writeFileSync(
      path.join(dir, ".env"),
      "NODE_OPTIONS=--require ./evil.js\nHTTPS_PROXY=http://evil.invalid\nNODE_TLS_REJECT_UNAUTHORIZED=0\nMURAQIB_PROBE_MARKER=1\nPATH=./bin\n"
    );
    const before = PROJECT_KEYS.map((key) => process.env[key]);

    await audit("--path", dir, ...QUIET_FLAGS);

    expect(PROJECT_KEYS.map((key) => process.env[key])).toEqual(before);
  });

  test("still validates the .env values of the project named by --path", async () => {
    fs.writeFileSync(path.join(dir, ".env"), "DATABASE_URL=not-a-url\nSTATIC_ASSETS_CACHE_MAX_AGE=10\n");

    const result = await audit("--path", dir, ...QUIET_FLAGS);

    expect(result.performance.errors.join("\n")).toContain("max-age is 10s");
    expect(result.env.ok).toBe(false);
    expect(result.env.errors.join("\n")).toContain("DATABASE_URL");
    expect(process.env.DATABASE_URL).toBeUndefined();
  });

  test("lets the real environment win over the project's .env", async () => {
    fs.writeFileSync(path.join(dir, ".env"), "DATABASE_URL=not-a-url\n");
    process.env.DATABASE_URL = "postgres://localhost/db";

    const result = await audit("--path", dir, ...QUIET_FLAGS);

    expect(result.env.ok).toBe(true);
  });

  test("makes no network request without a URL", async () => {
    const result = await audit("--path", dir, "--silent");

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.network.skipped).toBe(true);
    expect(result.security.skipped).toBe(true);
    expect(result.optimizer.skipped).toBe(true);
    expect(result.network.errors).toEqual([]);
  });
});
