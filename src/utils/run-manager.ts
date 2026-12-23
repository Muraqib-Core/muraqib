import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import path from "node:path";
import { commandLine, managerCommand } from "./package-manager-command.js";

/** Default time a package-manager command may run before its whole process tree is killed. */
export const DEFAULT_PM_TIMEOUT_MS = 300_000;

/** Environment variable that overrides the default timeout, in milliseconds. */
export const PM_TIMEOUT_ENV = "MURAQIB_PM_TIMEOUT_MS";

const BYTES_PER_KIB = 1024;
const MAX_CAPTURE = BYTES_PER_KIB * BYTES_PER_KIB;
/** After the child exits, how long to wait for its pipes to drain before giving up on them. */
const PIPE_GRACE_MS = 500;
const MS_PER_SECOND = 1000;
const TASKKILL_TIMEOUT_MS = 10_000;

/** Why a run did not finish normally. */
export type RunFailureKind = "timeout" | "cancelled" | "exit" | "spawn";

/** Thrown by {@link runManager} when the command timed out, was cancelled, failed to start or exited non-zero. */
export class ManagerCommandError extends Error {
  /** `ETIMEDOUT` for a timeout, `ENOENT` when the command was not found, otherwise undefined. */
  public readonly code: string | undefined;

  constructor(
    message: string,
    public readonly kind: RunFailureKind,
    public readonly output: string,
    public readonly exitCode: number | null,
    code?: string,
  ) {
    super(message);
    this.name = "ManagerCommandError";
    this.code = code;
  }
}

/** A function that kills a process and all of its descendants. Must not throw. */
export type TreeKiller = (pid: number, platform: NodeJS.Platform) => void;

/** Options for {@link runManager}. */
export interface RunManagerOptions {
  /** Working directory. */
  cwd: string;
  /** Environment for the child; defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** Kill after this many milliseconds; defaults to `MURAQIB_PM_TIMEOUT_MS`, then 5 minutes. */
  timeoutMs?: number;
  /** Aborting the signal kills the tree and rejects with `kind: "cancelled"`. */
  signal?: AbortSignal;
  /** Platform to behave as; a parameter so tests can exercise the win32 branch on Linux. */
  platform?: NodeJS.Platform;
  /** Replaces the real tree killer (tests). */
  killTree?: TreeKiller;
  /** Replaces `child_process.spawn` (tests). */
  spawnFn?: (command: string, args: string[], options: SpawnOptions) => ChildProcess;
}

/**
 * The timeout to use: an explicit value, else `MURAQIB_PM_TIMEOUT_MS` when it is a positive integer, else 5 minutes.
 *
 * @param explicit - Timeout the caller asked for
 * @param env - Environment to read the override from
 * @returns Milliseconds
 */
export function resolveTimeoutMs(explicit?: number, env: NodeJS.ProcessEnv = process.env): number {
  if (explicit !== undefined && explicit > 0) return explicit;
  const raw = env[PM_TIMEOUT_ENV];
  const parsed = raw === undefined ? Number.NaN : Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_PM_TIMEOUT_MS;
}

/** Full path of `taskkill`: a bare name is looked up in the current folder (the project) before `PATH`. */
function taskkillPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.win32.join(env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
}

/**
 * Kills `pid` and every descendant. Win32: `taskkill /pid <pid> /T /F`, waited for, so that the tree is dead before the
 * caller restores files it may still be writing. POSIX: SIGKILL to the process group
 * (the child is started detached, so its pid is the group id).
 *
 * @param pid - Child pid
 * @param platform - Platform to behave as
 * @param spawnFn - Replaces the waited-for `taskkill` with an asynchronous start (tests)
 */
export function killProcessTree(
  pid: number,
  platform: NodeJS.Platform = process.platform,
  spawnFn?: (command: string, args: string[], options: SpawnOptions) => ChildProcess,
): void {
  try {
    if (platform === "win32") {
      const args = ["/pid", String(pid), "/T", "/F"];
      const options = { stdio: "ignore" as const, windowsHide: true };
      if (spawnFn === undefined) spawnSync(taskkillPath(), args, { ...options, timeout: TASKKILL_TIMEOUT_MS });
      else spawnFn(taskkillPath(), args, options).on("error", () => undefined);
    } else {
      process.kill(-pid, "SIGKILL");
    }
  } catch {
    // The process is already gone.
  }
}

function describeFailure(label: string, kind: RunFailureKind, timeoutMs: number, exitCode: number | null): string {
  if (kind === "timeout") return `${label} timed out after ${Math.round(timeoutMs / MS_PER_SECOND)}s and was killed`;
  if (kind === "cancelled") return `${label} was cancelled`;
  return `${label} exited with code ${exitCode ?? "unknown"}`;
}

/**
 * Runs a package manager (or any command) asynchronously and never waits on open pipes after a kill.
 * It reuses {@link managerCommand} for the Windows `.cmd` shim. On timeout or cancel the whole process tree is
 * killed, the output streams are destroyed, and the promise settles at once, even when a grandchild ignores
 * signals or keeps the pipes open.
 *
 * @param name - `npm`, `pnpm`, `yarn`, `bun`, or any other command
 * @param args - Arguments (static strings, never user input)
 * @param options - See {@link RunManagerOptions}
 * @returns The captured stdout and stderr tail
 * @throws {ManagerCommandError} On timeout, cancel, spawn failure or a non-zero exit
 */
export function runManager(name: string, args: string[], options: RunManagerOptions): Promise<string> {
  const platform = options.platform ?? process.platform;
  const timeoutMs = resolveTimeoutMs(options.timeoutMs);
  const launcher = managerCommand(name, platform, options.env === undefined ? {} : { env: options.env });
  const line = commandLine(launcher, args);
  const label = `${name} ${args.join(" ")}`.trim();
  const spawnFn = options.spawnFn ?? spawn;
  const killTree: TreeKiller = options.killTree ?? ((pid, plat) => killProcessTree(pid, plat));

  return new Promise<string>((resolve, reject) => {
    let captured = "";
    let settled = false;
    let child: ChildProcess | undefined;

    const finish = (action: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      action();
    };
    const stop = (kind: "timeout" | "cancelled"): void => {
      finish(() => {
        if (child?.pid !== undefined) killTree(child.pid, platform);
        child?.stdout?.destroy();
        child?.stderr?.destroy();
        child?.unref();
        reject(new ManagerCommandError(describeFailure(label, kind, timeoutMs, null), kind, captured, null, kind === "timeout" ? "ETIMEDOUT" : undefined));
      });
    };
    const onAbort = (): void => stop("cancelled");
    const timer = setTimeout(() => stop("timeout"), timeoutMs);

    // cmd.exe cannot use a network path as its current folder: it would run the command in the Windows folder instead.
    if (launcher.shell && options.cwd.startsWith("\\\\")) {
      finish(() => reject(new ManagerCommandError(`${label} cannot run in a network (UNC) folder on Windows; map it to a drive letter first`, "spawn", "", null)));
      return;
    }

    if (options.signal?.aborted === true) {
      stop("cancelled");
      return;
    }
    options.signal?.addEventListener("abort", onAbort, { once: true });

    try {
      child = spawnFn(line.command, line.args, {
        cwd: options.cwd,
        env: options.env ?? process.env,
        shell: launcher.shell,
        stdio: ["ignore", "pipe", "pipe"],
        detached: platform !== "win32",
        windowsHide: true,
      });
    } catch (error: unknown) {
      finish(() => reject(new ManagerCommandError(`${label} could not start: ${error instanceof Error ? error.message : String(error)}`, "spawn", "", null)));
      return;
    }

    const collect = (chunk: Buffer): void => {
      captured = (captured + chunk.toString("utf-8")).slice(-MAX_CAPTURE);
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    child.on("error", (error: NodeJS.ErrnoException) => {
      finish(() => reject(new ManagerCommandError(`${label} could not start: ${error.message}`, "spawn", captured, null, error.code)));
    });
    // Settle on "exit" plus a short grace for trailing output; "close" alone waits for the pipes, which a
    // surviving grandchild can hold open forever.
    const settleExit = (code: number | null): void => {
      finish(() => {
        child?.stdout?.destroy();
        child?.stderr?.destroy();
        if (code === 0) resolve(captured);
        else reject(new ManagerCommandError(describeFailure(label, "exit", timeoutMs, code), "exit", captured, code));
      });
    };
    child.on("close", (code) => settleExit(code));
    child.on("exit", (code) => {
      setTimeout(() => settleExit(code), PIPE_GRACE_MS).unref();
    });
  });
}
