import { spawn } from "node:child_process";
import { killProcessTree } from "../../utils/run-manager.js";
import { existsSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { containsSecret, redactText } from "../explain/redact.js";
import { applyEdits, copyProject, removeCopy } from "./project-copy.js";
import type { ProposedFix } from "./types.js";

/** Default time limit of one verify command, in milliseconds. */
export const DEFAULT_VERIFY_TIMEOUT_MS = 120_000;
/** Lines of command output shown after a failure. */
const OUTPUT_LINES = 20;
/** Output kept in memory per run (the tail is what matters). */
const CAPTURE_KIB = 64;
const BYTES_PER_KIB = 1024;
const MAX_CAPTURE = CAPTURE_KIB * BYTES_PER_KIB;
const MS_PER_SECOND = 1000;
/**
 * Names of variables never handed to a command: these run the audited project's own code. `PWD`, `OLDPWD`,
 * `GIT_AUTHOR_NAME` and `XAUTHORITY` do not match.
 */
const CREDENTIAL_NAME =
  /token|secret|passw(?:or)?d|passphrase|_pwd$|private[_-]?key|api[_-]?key|access[_-]?key|(?:^|_)key$|credential|(?:^|_)auth(?:_|$)|connection[_-]?string|webhook|cookie|(?:^|_)pat$|(?:^|_)dsn$/i;
/** A URL with a password in it (`postgres://user:pass@host`), whatever the variable is called. */
const URL_WITH_PASSWORD = /^[a-z][a-z0-9+.-]*:\/\/[^\s/@:]*:[^\s/@]+@/i;
/** Proxy addresses are kept even with a password: without them a build behind a proxy cannot reach anything. */
const PROXY_NAME = /_proxy$/i;
/** Said before a session that runs the project's own scripts, and in the help text. */
export const TRUSTED_PROJECT_NOTICE =
  "fix and run execute the project's own code (tsc, lint and test scripts, --verify-cmd), also with --dry-run: use them only on projects you trust. " +
  "Variables that look like credentials are removed from the environment of those commands, but they can still read your files.";
/** Warning text when the command already fails on the unmodified project. */
export const BASELINE_FAILING = "verify-cmd baseline already failing - not used";

/** One TypeScript compiler diagnostic line (`a.ts(3,5): error TS7006: ...`, printed with `--pretty false`). */
const TS_ERROR_LINE = /\berror TS\d+:/;

/** A diagnostic that belongs to no file: a removed or unusable option, a missing type library, `rootDir`. */
const GLOBAL_ERROR_LINE = /^error TS\d+:/;
/** A diagnostic in a JSON config file, with its code. */
const CONFIG_ERROR_LINE = /\.json\(\d+,\d+\): error TS(\d+):/;
/** A diagnostic at a place in a file, with its code. */
const FILE_ERROR_LINE = /\(\d+,\d+\): error TS(\d+):/;
/** Config file errors after which the compiler still checks the code: an unknown option or option value. */
const NON_BLOCKING_CONFIG_CODES: ReadonlySet<number> = new Set([5023, 5024, 5025, 6046]);

/** Codes in the type checker's ranges that the parser reports: JSX, import attributes, a `for` loop. */
const PARSER_CODES_IN_TYPE_RANGES: ReadonlySet<number> = new Set([2458, 2657, 2880]);
/** Codes outside 2xxx and 7xxx that only a type check reports: unused declarations and `unknown` values. */
const OTHER_TYPE_CHECK_CODES: ReadonlySet<number> = new Set([6133, 6192, 6196, 6198, 18046, 18047, 18048, 18049]);

/** A code that appears only when the compiler went on to check types. */
function isTypeCheckCode(code: number): boolean {
  if (OTHER_TYPE_CHECK_CODES.has(code)) return true;
  return ((code >= 2000 && code < 3000) || (code >= 7000 && code < 8000)) && !PARSER_CODES_IN_TYPE_RANGES.has(code);
}

/** A syntax error, or TypeScript syntax in a JavaScript file: the compiler stops before it checks any type. */
function isSyntaxCode(code: number): boolean {
  if (PARSER_CODES_IN_TYPE_RANGES.has(code) || code === 6188 || code === 6189) return true;
  return (code >= 1000 && code < 2000) || (code >= 8000 && code < 8100) || (code >= 17000 && code < 17100) || (code >= 18000 && code < 18040);
}

/**
 * The first diagnostic that shows `tsc` stopped before checking the code. It then prints no type errors at all, so the
 * number of errors says nothing about what a change adds. One type error in a source file proves the opposite, whatever
 * else is printed. Without one, an unrecognised syntax or option error counts as a stop: "not checked" is the safe answer.
 *
 * @param lines - `error TS` lines of one run
 * @returns The line, redacted, or `undefined` when the code was type-checked
 */
export function typeCheckBlocker(lines: readonly string[]): string | undefined {
  const checked = lines.some((line) => {
    const code = FILE_ERROR_LINE.exec(line)?.[1];
    return code !== undefined && !CONFIG_ERROR_LINE.test(line) && isTypeCheckCode(Number(code));
  });
  if (checked) return undefined;
  const found = lines.find((line) => {
    const config = CONFIG_ERROR_LINE.exec(line)?.[1];
    if (config !== undefined) return !NON_BLOCKING_CONFIG_CODES.has(Number(config));
    if (GLOBAL_ERROR_LINE.test(line)) return true;
    const code = FILE_ERROR_LINE.exec(line)?.[1];
    return code !== undefined && isSyntaxCode(Number(code));
  });
  return found === undefined ? undefined : safeOutput(found);
}

/** Why a run with a {@link typeCheckBlocker} cannot be used. */
const blockedReason = (line: string): string => `the compiler stops before it checks types: ${line}`;

/** Counts the lines of a stream that match {@link TS_ERROR_LINE}, across chunk boundaries, without keeping the text. */
class ErrorLineCounter {
  count = 0;
  /** The first {@link MAX_KEPT_ERRORS} diagnostic lines, so two runs can be compared; `count` still counts every one. */
  readonly lines: string[] = [];
  private partial = "";

  push(chunk: string): void {
    const lines = (this.partial + chunk).split(/\r?\n/);
    this.partial = lines.pop() ?? "";
    for (const line of lines) this.see(line);
  }

  finish(): number {
    this.see(this.partial);
    this.partial = "";
    return this.count;
  }

  private see(line: string): void {
    if (!TS_ERROR_LINE.test(line)) return;
    this.count += 1;
    if (this.lines.length < MAX_KEPT_ERRORS) this.lines.push(line);
  }
}

/** Diagnostic lines kept per run for comparing a run with its baseline. */
const MAX_KEPT_ERRORS = 2000;

/** Result of running one command once. */
export interface CommandRun {
  ok: boolean;
  /** Number of `error TS<nnnn>:` lines the command printed (all of them, not only the kept tail). */
  tsErrors: number;
  /** The first diagnostic lines themselves (at most 2000), raw. */
  errorLines: string[];
  /** Why it failed, in the form `exit 1`, `timed out after 5s` or `could not start: ...`. Empty on success. */
  detail: string;
  /** Last lines of combined stdout/stderr (raw, not yet redacted). */
  output: string;
}

/** What the commands said about an accepted fix: which passed and which could not be used. */
export interface CommandSummary {
  passed: string[];
  warnings: string[];
}

/** Verdict of {@link CommandChecker.check}. A rejection carries the redacted output tail. */
export type CommandCheckOutcome =
  | { ok: true; summary: CommandSummary }
  | { ok: false; reason: string; output: string; summary: CommandSummary };

/** Options of {@link CommandChecker}. */
export interface CommandCheckerOptions {
  /** Shell commands given by the user, run in order. */
  commands: readonly string[];
  timeoutMs: number;
  /** The real project: its `node_modules` is linked into every temp copy. Never written to. */
  projectRoot: string;
  /**
   * When true a command that already fails on the unmodified copy REJECTS the fix instead of being ignored. Used for the
   * checks an AI-written patch must pass (the project's tests): a check that cannot pass before the change proves nothing after it.
   */
  strictBaseline?: boolean | undefined;
  /** Test hook: creates the `node_modules` link. Defaults to a dir symlink (junction on Windows). */
  link?: ((target: string, path: string) => void) | undefined;
}

/** The environment a command sees: the parent env without API keys and other credential-like variables. Never logged. */
export function commandEnv(parent: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...parent };
  for (const [name, value] of Object.entries(env)) {
    if (CREDENTIAL_NAME.test(name) || (!PROXY_NAME.test(name) && URL_WITH_PASSWORD.test(value ?? ""))) delete env[name];
  }
  return env;
}

function defaultLink(target: string, path: string): void {
  symlinkSync(target, path, process.platform === "win32" ? "junction" : "dir");
}

function tail(text: string): string {
  return text.split(/\r?\n/).filter((l) => l.trim() !== "").slice(-OUTPUT_LINES).join("\n");
}

/**
 * Runs `command` through the platform shell in `cwd`. The user wrote the command, so `shell: true` is
 * intended. On timeout the whole process tree is killed (process group on POSIX, `taskkill /T /F` on Windows).
 *
 * @param command - Shell command line
 * @param cwd - Folder to run in
 * @param timeoutMs - Kill after this many milliseconds
 * @param extraEnv - Variables added to the (sanitised) environment, for example `CI=1` so a test runner does not watch
 * @returns Success flag, failure detail and the raw output tail
 */
export function runCommand(command: string, cwd: string, timeoutMs: number, extraEnv?: NodeJS.ProcessEnv): Promise<CommandRun> {
  return new Promise((resolve) => {
    let captured = "";
    let settled = false;
    const errors = new ErrorLineCounter();
    const done = (run: Omit<CommandRun, "output" | "tsErrors" | "errorLines">): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...run, tsErrors: errors.finish(), errorLines: errors.lines, output: tail(captured) });
    };
    const child = spawn(command, { cwd, shell: true, env: { ...commandEnv(), ...extraEnv }, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const timer = setTimeout(() => {
      if (child.pid !== undefined) killProcessTree(child.pid);
      child.stdout?.destroy();
      child.stderr?.destroy();
      done({ ok: false, detail: `timed out after ${Math.round(timeoutMs / MS_PER_SECOND)}s` });
    }, timeoutMs);
    const collect = (chunk: Buffer): void => {
      const text = chunk.toString("utf-8");
      errors.push(text);
      captured = (captured + text).slice(-MAX_CAPTURE);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", (error) => done({ ok: false, detail: `could not start: ${error.message}` }));
    child.on("close", (code, signal) => done(code === 0 ? { ok: true, detail: "" } : { ok: false, detail: code === null ? `signal ${signal ?? "unknown"}` : `exit ${code}` }));
  });
}

/**
 * Last ~20 lines of output, redacted; a line that still looks like a secret becomes `(line hidden)`.
 *
 * @param output - Raw command output
 * @returns Text that is safe to show
 */
export function safeOutput(output: string): string {
  return tail(output).split("\n").filter((l) => l !== "").map((line) => {
    const redacted = redactText(line);
    return containsSecret(redacted) ? "(line hidden)" : redacted;
  }).join("\n");
}

/** The diagnostic lines of `after` that `before` did not have (each line counted once per occurrence), in order. */
export function newErrorLines(before: readonly string[], after: readonly string[]): string[] {
  const left = new Map<string, number>();
  for (const line of before) left.set(line, (left.get(line) ?? 0) + 1);
  const added = after.filter((line) => {
    const n = left.get(line) ?? 0;
    if (n === 0) return true;
    left.set(line, n - 1);
    return false;
  });
  return added;
}

/** {@link newErrorLines} as one text block. */
function newLines(before: readonly string[], after: readonly string[]): string {
  return newErrorLines(before, after).join("\n");
}

/**
 * Verdict of {@link CommandChecker.countErrors}: both counts and the errors that are new (redacted), or why they could not
 * be measured. `stopped` is set when only the changed copy makes the compiler stop early: the change broke the check.
 */
export type ErrorCountOutcome = { ok: true; before: number; after: number; output: string; stopped?: string } | { ok: false; reason: string };

/**
 * Links the real project's `node_modules` into a temp copy (a junction on Windows) so commands find their tools.
 *
 * @param projectRoot - The real project; never written to
 * @param copy - The temp copy
 * @param link - Test hook replacing the link call
 * @param summary - Receives a warning when the link fails
 */
export function linkNodeModules(projectRoot: string, copy: string, link: CommandCheckerOptions["link"], summary: CommandSummary): void {
  const target = join(projectRoot, "node_modules");
  if (!existsSync(target)) return;
  try {
    (link ?? defaultLink)(target, join(copy, "node_modules"));
  } catch (error) {
    summary.warnings.push(`node_modules could not be linked into the copy (${error instanceof Error ? error.message : "unknown error"}); commands may fail to find tools`);
  }
}

/**
 * Optional stronger verification: runs user-supplied commands (for example a type-check or the tests)
 * on a temp copy of the project with the fix applied. Each command is first run once on the unmodified
 * copy; if that fails, the command cannot judge a fix and is not used. The baseline is cached for the
 * whole session. The real project is never modified (its `node_modules` is only linked).
 */
export class CommandChecker {
  private readonly baselines = new Map<string, Promise<CommandRun>>();

  constructor(private readonly options: CommandCheckerOptions) {}

  /**
   * Checks a fix against the commands.
   *
   * @param workRoot - Project folder the fix applies to (the session's working tree)
   * @param fix - The fix that passed the audit verification
   * @returns ok with the commands that passed and warnings, or a rejection with reason and redacted output
   */
  async check(workRoot: string, fix: ProposedFix): Promise<CommandCheckOutcome> {
    const summary: CommandSummary = { passed: [], warnings: [] };
    const copy = copyProject(workRoot);
    try {
      this.linkModules(copy, summary);
      const usable: string[] = [];
      for (const command of this.options.commands) {
        if (await this.baseline(command, copy)) usable.push(command);
        else if (this.options.strictBaseline === true) return { ok: false, reason: `verify command already fails before the change, so it cannot judge it: ${command}`, output: "", summary };
        else summary.warnings.push(`${BASELINE_FAILING}: ${command}`);
      }
      applyEdits(copy, fix.edits);
      for (const command of usable) {
        const run = await runCommand(command, copy, this.options.timeoutMs);
        if (!run.ok) return { ok: false, reason: `verify command failed: ${command} (${run.detail})`, output: safeOutput(run.output), summary };
        summary.passed.push(command);
      }
      return { ok: true, summary };
    } finally {
      try {
        removeCopy(copy);
      } catch {
        // The verdict is already decided; a copy a killed process still holds is left to the OS temp cleanup.
      }
    }
  }

  /**
   * Runs `command` (a type-check such as `tsc --noEmit`) on a copy of the working tree before and after the fix and
   * counts its `error TS` lines. Unlike {@link check}, a failing baseline is fine (the project may already have errors):
   * what matters is the difference. Nothing is cached, because the working tree changes after each kept fix. Unusable
   * when a run fails without printing a single diagnostic (the compiler is missing, the command is wrong, a timeout), or
   * when the unmodified copy already stops the compiler before it checks types ({@link typeCheckBlocker}).
   *
   * @param workRoot - Project folder the fix applies to
   * @param fix - The fix to try
   * @param command - Shell command that prints TypeScript diagnostics on separate lines
   * @returns The counts, or the reason they are unknown
   */
  async countErrors(workRoot: string, fix: ProposedFix, command: string): Promise<ErrorCountOutcome> {
    const copy = copyProject(workRoot);
    try {
      this.linkModules(copy, { passed: [], warnings: [] });
      const before = await runCommand(command, copy, this.options.timeoutMs);
      if (!before.ok && before.tsErrors === 0) return { ok: false, reason: `could not measure the errors before the change (${before.detail})` };
      const blocked = typeCheckBlocker(before.errorLines);
      if (blocked !== undefined) return { ok: false, reason: blockedReason(blocked) };
      applyEdits(copy, fix.edits);
      const after = await runCommand(command, copy, this.options.timeoutMs);
      if (!after.ok && after.tsErrors === 0) return { ok: false, reason: `could not measure the errors after the change (${after.detail})` };
      const stopped = typeCheckBlocker(after.errorLines);
      return { ok: true, before: before.tsErrors, after: after.tsErrors, output: safeOutput(newLines(before.errorLines, after.errorLines)), ...(stopped === undefined ? {} : { stopped }) };
    } finally {
      try {
        removeCopy(copy);
      } catch {
        // The verdict is already decided; a copy a killed process still holds is left to the OS temp cleanup.
      }
    }
  }

  /**
   * Runs a type-check command on a copy of the working tree with `edits` applied and returns its diagnostic lines.
   * One run, nothing cached; the real project is never written.
   *
   * @param workRoot - Project folder to copy
   * @param edits - Files to overwrite in the copy before the run (none: measure the tree as it is)
   * @param command - Shell command that prints TypeScript diagnostics on separate lines
   * @returns The lines (at most 2000), or why they are unknown (a run that fails without a single diagnostic, or stops
   *   before it checks types)
   */
  async measureErrors(workRoot: string, edits: ProposedFix["edits"], command: string): Promise<{ ok: true; lines: string[] } | { ok: false; reason: string }> {
    const copy = copyProject(workRoot);
    try {
      this.linkModules(copy, { passed: [], warnings: [] });
      applyEdits(copy, edits);
      const run = await runCommand(command, copy, this.options.timeoutMs);
      if (!run.ok && run.tsErrors === 0) return { ok: false, reason: `the compiler could not run (${run.detail})` };
      const blocked = typeCheckBlocker(run.errorLines);
      if (blocked !== undefined) return { ok: false, reason: blockedReason(blocked) };
      return { ok: true, lines: run.errorLines };
    } finally {
      try {
        removeCopy(copy);
      } catch {
        // A copy a killed process still holds is left to the OS temp cleanup.
      }
    }
  }

  /** True when the command passes on the unmodified copy; computed once per command per session. */
  private async baseline(command: string, copy: string): Promise<boolean> {
    let run = this.baselines.get(command);
    if (run === undefined) {
      run = runCommand(command, copy, this.options.timeoutMs);
      this.baselines.set(command, run);
    }
    return (await run).ok;
  }

  private linkModules(copy: string, summary: CommandSummary): void {
    linkNodeModules(this.options.projectRoot, copy, this.options.link, summary);
  }
}
