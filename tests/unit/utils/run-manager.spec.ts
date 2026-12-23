import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PassThrough } from "node:stream";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  DEFAULT_PM_TIMEOUT_MS,
  ManagerCommandError,
  PM_TIMEOUT_ENV,
  killProcessTree,
  resolveTimeoutMs,
  runManager,
} from "../../../src/utils/run-manager.js";
import * as launcher from "../../../src/utils/package-manager-command.js";

interface FakeChild extends EventEmitter {
  pid: number;
  stdout: PassThrough;
  stderr: PassThrough;
  unref: () => void;
}

function fakeChild(pid = 4242): FakeChild {
  return Object.assign(new EventEmitter(), { pid, stdout: new PassThrough(), stderr: new PassThrough(), unref: vi.fn() });
}

type SpawnCall = { command: string; args: string[]; options: SpawnOptions };

function fakeSpawn(child: FakeChild): { spawnFn: (c: string, a: string[], o: SpawnOptions) => ChildProcess; calls: SpawnCall[] } {
  const calls: SpawnCall[] = [];
  return {
    calls,
    spawnFn: (command, args, options) => {
      calls.push({ command, args, options });
      return child as unknown as ChildProcess;
    },
  };
}

async function failure(promise: Promise<unknown>): Promise<ManagerCommandError> {
  try {
    await promise;
  } catch (error: unknown) {
    if (error instanceof ManagerCommandError) return error;
    throw error;
  }
  throw new Error("expected the promise to reject");
}

describe("resolveTimeoutMs", () => {
  test("defaults to five minutes", () => {
    expect(resolveTimeoutMs(undefined, {})).toBe(DEFAULT_PM_TIMEOUT_MS);
    expect(DEFAULT_PM_TIMEOUT_MS).toBe(300_000);
  });

  test("MURAQIB_PM_TIMEOUT_MS overrides the default", () => {
    expect(resolveTimeoutMs(undefined, { [PM_TIMEOUT_ENV]: "1500" })).toBe(1500);
  });

  test("ignores a value that is not a positive integer", () => {
    for (const bad of ["abc", "-5", "0", "1.5", ""]) expect(resolveTimeoutMs(undefined, { [PM_TIMEOUT_ENV]: bad })).toBe(DEFAULT_PM_TIMEOUT_MS);
  });

  test("an explicit value wins over the environment", () => {
    expect(resolveTimeoutMs(42, { [PM_TIMEOUT_ENV]: "1500" })).toBe(42);
  });
});

describe("killProcessTree", () => {
  afterEach(() => vi.restoreAllMocks());

  test("win32 runs taskkill /pid <pid> /T /F", () => {
    const taskkill = fakeChild();
    const { spawnFn, calls } = fakeSpawn(taskkill);
    killProcessTree(77, "win32", spawnFn);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toMatch(/^[A-Za-z]:\\.*\\System32\\taskkill\.exe$/);
    expect(calls[0]?.args).toEqual(["/pid", "77", "/T", "/F"]);
    expect(calls[0]?.options.windowsHide).toBe(true);
    expect(() => taskkill.emit("error", new Error("missing"))).not.toThrow();
  });

  test("win32 swallows a taskkill that cannot start", () => {
    expect(() => killProcessTree(1, "win32", () => { throw new Error("nope"); })).not.toThrow();
  });

  test("POSIX kills the whole process group", () => {
    const kill = vi.spyOn(process, "kill").mockImplementation(() => true);
    killProcessTree(88, "linux");
    expect(kill).toHaveBeenCalledWith(-88, "SIGKILL");
  });

  test("POSIX swallows a group that is already gone", () => {
    vi.spyOn(process, "kill").mockImplementation(() => { throw new Error("ESRCH"); });
    expect(() => killProcessTree(88, "linux")).not.toThrow();
  });
});

describe("runManager with a fake child", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test("win32 launches npm in the project folder, hidden, not detached", async () => {
    const child = fakeChild();
    const { spawnFn, calls } = fakeSpawn(child);
    const env = { PATH: "" };
    const run = runManager("npm", ["install"], { cwd: "C:\\app", env, platform: "win32", spawnFn, killTree: vi.fn() });
    child.stdout.write("added 1 package");
    child.emit("close", 0);
    await expect(run).resolves.toContain("added 1 package");
    expect(calls[0]?.command).toMatch(/npm/);
    expect(calls[0]).toMatchObject({ options: { windowsHide: true, detached: false, cwd: "C:\\app" } });
  });

  test("a shell launch puts the arguments in the command line, so Node does not warn (DEP0190)", async () => {
    vi.spyOn(launcher, "managerCommand").mockReturnValue({ command: '"C:\\Program Files\\nodejs\\npm.cmd"', shell: true });
    const child = fakeChild();
    const { spawnFn, calls } = fakeSpawn(child);
    const run = runManager("npm", ["install"], { cwd: "C:\\my app", platform: "win32", spawnFn, killTree: vi.fn() });
    child.emit("close", 0);
    await run;
    expect(calls[0]).toMatchObject({ command: '"C:\\Program Files\\nodejs\\npm.cmd" install', args: [], options: { shell: true, cwd: "C:\\my app" } });
  });

  test("a shell launch is refused in a network folder, where cmd.exe would run in the Windows folder", async () => {
    vi.spyOn(launcher, "managerCommand").mockReturnValue({ command: '"C:\\npm.cmd"', shell: true });
    const spawnFn = vi.fn();
    const error = await failure(runManager("npm", ["install"], { cwd: "\\\\server\\share\\app", platform: "win32", spawnFn }));
    expect(error.message).toContain("network (UNC) folder");
    expect(spawnFn).not.toHaveBeenCalled();
  });

  test("POSIX launches the child detached so its group can be killed", async () => {
    const child = fakeChild();
    const { spawnFn, calls } = fakeSpawn(child);
    const run = runManager("npm", ["install"], { cwd: "/app", platform: "linux", spawnFn, killTree: vi.fn() });
    child.emit("close", 0);
    await run;
    expect(calls[0]).toMatchObject({ command: "npm", options: { shell: false, detached: true, windowsHide: true } });
  });

  test("a child that never closes its pipes is killed on timeout and the promise settles", async () => {
    const child = fakeChild(555);
    const { spawnFn } = fakeSpawn(child);
    const killTree = vi.fn();
    const run = failure(runManager("npm", ["install"], { cwd: "/app", platform: "win32", timeoutMs: 1000, spawnFn, killTree }));
    child.stdout.write("Resolving...");
    await vi.advanceTimersByTimeAsync(1000);
    const error = await run;
    expect(error.kind).toBe("timeout");
    expect(error.code).toBe("ETIMEDOUT");
    expect(error.output).toContain("Resolving...");
    expect(error.message).toMatch(/timed out after 1s and was killed/);
    expect(killTree).toHaveBeenCalledWith(555, "win32");
    expect(child.stdout.destroyed).toBe(true);
    expect(child.stderr.destroyed).toBe(true);
  });

  test("the timeout comes from MURAQIB_PM_TIMEOUT_MS when none is passed", async () => {
    vi.stubEnv(PM_TIMEOUT_ENV, "250");
    const child = fakeChild();
    const { spawnFn } = fakeSpawn(child);
    const run = failure(runManager("npm", ["install"], { cwd: "/app", spawnFn, killTree: vi.fn() }));
    await vi.advanceTimersByTimeAsync(250);
    expect((await run).kind).toBe("timeout");
    vi.unstubAllEnvs();
  });

  test("an exit whose pipes stay open still settles after a short grace", async () => {
    const child = fakeChild();
    const { spawnFn } = fakeSpawn(child);
    const run = runManager("npm", ["install"], { cwd: "/app", spawnFn, killTree: vi.fn() });
    child.emit("exit", 0);
    await vi.advanceTimersByTimeAsync(600);
    await expect(run).resolves.toBe("");
  });

  test("a non-zero exit rejects with the code and the output", async () => {
    const child = fakeChild();
    const { spawnFn } = fakeSpawn(child);
    const run = failure(runManager("npm", ["install"], { cwd: "/app", spawnFn, killTree: vi.fn() }));
    child.stderr.write("npm ERR! boom");
    child.emit("close", 2);
    const error = await run;
    expect(error).toMatchObject({ kind: "exit", exitCode: 2 });
    expect(error.output).toContain("npm ERR! boom");
  });

  test("a child that cannot start rejects with its error code", async () => {
    const child = fakeChild();
    const { spawnFn } = fakeSpawn(child);
    const run = failure(runManager("npm", ["install"], { cwd: "/app", spawnFn, killTree: vi.fn() }));
    child.emit("error", Object.assign(new Error("spawn npm ENOENT"), { code: "ENOENT" }));
    expect(await run).toMatchObject({ kind: "spawn", code: "ENOENT" });
  });

  test("a spawn that throws rejects", async () => {
    const error = await failure(runManager("npm", [], { cwd: "/app", spawnFn: () => { throw new Error("EACCES"); } }));
    expect(error.kind).toBe("spawn");
    expect(error.message).toContain("EACCES");
  });

  test("aborting the signal kills the tree and rejects as cancelled", async () => {
    const child = fakeChild(9);
    const { spawnFn } = fakeSpawn(child);
    const killTree = vi.fn();
    const controller = new AbortController();
    const run = failure(runManager("npm", ["install"], { cwd: "/app", platform: "win32", signal: controller.signal, spawnFn, killTree }));
    controller.abort();
    expect((await run).kind).toBe("cancelled");
    expect(killTree).toHaveBeenCalledWith(9, "win32");
  });

  test("an already-aborted signal never starts the child", async () => {
    const spawnFn = vi.fn();
    const controller = new AbortController();
    controller.abort();
    const error = await failure(runManager("npm", [], { cwd: "/app", signal: controller.signal, spawnFn }));
    expect(error.kind).toBe("cancelled");
    expect(spawnFn).not.toHaveBeenCalled();
  });

  test("keeps only the tail of very large output", async () => {
    const child = fakeChild();
    const { spawnFn } = fakeSpawn(child);
    const run = runManager("npm", [], { cwd: "/app", spawnFn, killTree: vi.fn() });
    child.stdout.write("a".repeat(3 * 1024 * 1024));
    child.stdout.write("END");
    await vi.advanceTimersByTimeAsync(0);
    child.emit("close", 0);
    const output = await run;
    expect(output.length).toBeLessThanOrEqual(1024 * 1024);
    expect(output.endsWith("END")).toBe(true);
  });
});

describe.skipIf(process.platform === "win32")("runManager with real processes (POSIX)", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-run-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  function script(name: string, body: string): string[] {
    const file = path.join(dir, name);
    fs.writeFileSync(file, body);
    return [file];
  }

  function alive(pid: number): boolean {
    try {
      process.kill(pid, 0);
    } catch {
      return false;
    }
    // A killed process nobody has reaped yet is a zombie: it no longer runs.
    try {
      return !/^\d+ \(.*\) Z/.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8"));
    } catch {
      return true;
    }
  }

  test("runs a real command and returns its output", async () => {
    const output = await runManager(process.execPath, ["-e", "console.log('hello')"], { cwd: dir });
    expect(output).toContain("hello");
  });

  test("rejects with the exit code of a real failing command", async () => {
    const error = await failure(runManager(process.execPath, ["-e", "console.error('bad'); process.exit(3)"], { cwd: dir }));
    expect(error).toMatchObject({ kind: "exit", exitCode: 3 });
    expect(error.output).toContain("bad");
  });

  test("a grandchild that ignores SIGTERM and holds the pipes is killed with the tree, and the call settles", async () => {
    const args = script("hang.cjs", `
      const { spawn } = require("node:child_process");
      process.on("SIGTERM", () => {});
      const grandchild = spawn(process.execPath, ["-e", "process.on('SIGTERM',()=>{}); setInterval(()=>{},1000)"], { stdio: "inherit" });
      console.log("GRANDCHILD=" + grandchild.pid);
      setInterval(() => {}, 1000);
    `);
    const started = Date.now();
    const error = await failure(runManager(process.execPath, args, { cwd: dir, timeoutMs: 1500 }));
    expect(error.kind).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(8000);
    const pid = Number(/GRANDCHILD=(\d+)/.exec(error.output)?.[1]);
    expect(pid).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(alive(pid)).toBe(false);
  });

  test("cancelling kills a real child and rejects", async () => {
    const controller = new AbortController();
    const run = failure(runManager(process.execPath, ["-e", "setInterval(()=>{},1000)"], { cwd: dir, signal: controller.signal }));
    setTimeout(() => controller.abort(), 300);
    expect((await run).kind).toBe("cancelled");
  });
});
