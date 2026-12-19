import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../src/utils/run-manager.js", async (importOriginal) =>
  (await import("./exec-file-adapter.js")).runManagerViaExecFile(await importOriginal<typeof import("../../../src/utils/run-manager.js")>()),
);
vi.mock("../../../src/utils/manager-detector.js", () => ({
  detectProjectPackageManager: vi.fn(),
}));
vi.mock("../../../src/config/presets.js", () => ({
  MURAQIB_LOCAL_PRESETS: [{ groupName: "react-core-suite", packages: ["react", "react-dom"] }],
  fetchRemoteMuraqibPresets: vi.fn(),
}));

import { execFile } from "./exec-file-adapter.js";
import { detectProjectPackageManager } from "../../../src/utils/manager-detector.js";
import { fetchRemoteMuraqibPresets } from "../../../src/config/presets.js";
import { runMuraqibUpgradeOrchestrator } from "../../../src/core/upgrade-orchestrator.js";

// On Windows the orchestrator launches "npm.cmd"; the tests care about the tool, not the shim suffix.
const tool = (command: unknown): string => String(command).replace(/\.cmd$/, "");

type Outcome = (command: string, args: string[]) => Error | null;
const mockExec = (outcome: Outcome = () => null): void => {
  vi.mocked(execFile).mockImplementation(((command: string, args: string[], _o: unknown, cb: (e: Error | null, so: string, se: string) => void) => {
    cb(outcome(tool(command), args), "", "");
    return undefined as never;
  }) as never);
};
const calledWith = (command: string, args?: string[]): boolean =>
  vi.mocked(execFile).mock.calls.some((c) => tool(c[0]) === command && (args === undefined || JSON.stringify(c[1]) === JSON.stringify(args)));

const run = (over: Partial<Parameters<typeof runMuraqibUpgradeOrchestrator>[0]> = {}) =>
  runMuraqibUpgradeOrchestrator({
    packageName: "lodash",
    currentValue: "^1.0.0",
    newVersion: "2.0.0",
    rangeStrategy: "replace",
    ...over,
  });

describe("upgrade orchestrator flows", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(detectProjectPackageManager).mockReturnValue("npm");
    mockExec();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  test("rejects an empty new version", async () => {
    const result = await run({ newVersion: "  " });
    expect(result.updatedVersion).toBeNull();
  });

  test("skips packages whose current version cannot be parsed", async () => {
    const result = await run({ currentValue: "workspace:*" });
    expect(result).toMatchObject({ updatedVersion: null, skipReason: "invalid-version" });
  });

  test("bumps the version and runs the build for the detected manager", async () => {
    const result = await run();
    expect(result.updatedVersion).toBe("^2.0.0");
    expect(calledWith("npm", ["run", "build"])).toBe(true);
  });

  test.each([
    ["yarn", "yarn", ["build"]],
    ["pnpm", "pnpm", ["-w", "build"]],
    ["unknown", "npm", ["run", "build"]],
  ])("uses the %s build command", async (manager, command, args) => {
    vi.mocked(detectProjectPackageManager).mockReturnValue(manager as never);
    await run();
    expect(calledWith(command, args)).toBe(true);
  });

  test("reports the matching preset group, fetching remote presets when a url is given", async () => {
    vi.mocked(fetchRemoteMuraqibPresets).mockResolvedValue([
      { groupName: "remote-group", packages: ["lodash"] },
    ]);
    await run({ remotePresetUrl: "http://presets" });
    expect(fetchRemoteMuraqibPresets).toHaveBeenCalledWith("http://presets");
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("remote-group"));
  });

  test("ignores a blank remote preset url and uses local presets", async () => {
    await run({ packageName: "react", currentValue: "^18.0.0", newVersion: "18.3.0", remotePresetUrl: " " });
    expect(fetchRemoteMuraqibPresets).not.toHaveBeenCalled();
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("react-core-suite"));
  });

  test("runs the schema migration for a breaking major and records success", async () => {
    const result = await run({ packageName: "tailwindcss", currentValue: "^3.4.0", newVersion: "4.0.0" });
    expect(result.schemaMigrated).toBe(true);
    expect(calledWith("npx", ["@tailwindcss/upgrade@latest", "--yes"])).toBe(true);
  });

  test("continues to the build when the migration command fails", async () => {
    mockExec((command) => (command === "npx" ? new Error("codemod failed") : null));
    const result = await run({ packageName: "prisma", currentValue: "^5.0.0", newVersion: "6.0.0" });
    expect(result.schemaMigrated).toBe(false);
    expect(result.updatedVersion).toBe("^6.0.0");
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("schema migration failed"));
  });

  test("returns the original version when the build fails", async () => {
    mockExec(() => new Error("build failed"));
    const result = await run();
    expect(result).toEqual({ updatedVersion: "^1.0.0", schemaMigrated: false });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("Integrity Failure"));
  });

  test("does nothing when the new version is not newer", async () => {
    const result = await run({ currentValue: "^2.0.0", newVersion: "1.0.0" });
    expect(execFile).not.toHaveBeenCalled();
    expect(result.schemaMigrated).toBe(false);
  });

  test("uses keep-both for the widen strategy", async () => {
    const result = await run({ rangeStrategy: "widen" });
    expect(result.updatedVersion).toContain("2.0.0");
  });
});
