/**
 * CLI argument parsing: flag table, command words and project-root resolution.
 */
import { existsSync, statSync } from "fs";
import { KNOWN_MODULES, unknownModuleMessage } from "../agent-v2/modules.js";
import { homedir } from "os";
import { resolve } from "path";
import type { CliOptions, OutputFormat } from "./types.js";
import type { ValidationEngineName } from "../scan/guard/core/engine-detector.js";
import { CLI_FLAGS } from "../shared/constants.js";
import { UsageError, usageMessage } from "../shared/usage-error.js";
import { FAIL_ON_LEVELS, isFailOnLevel } from "../core/audit-exit-code.js";
import { nonEmpty } from "../utils/defaults.js";
import { printHelp } from "./help.js";
import { MIN_MAX_LINES } from "./text-report.js";
import { readPackageVersion } from "./package-version.js";

export interface ExtendedCliOptions extends Partial<CliOptions> {
  /** Positional arguments that look like a directory and were not used; the CLI warns about each one. */
  ignoredPaths?: string[];
  command?: "audit" | "resolve" | "agent" | "context" | "tool-schema";
  dockerNative?: boolean;
  maxIssues?: number;
  interactive?: boolean;
  osv?: boolean;
  docker?: boolean;
  aiAdvisory?: boolean;
  /** `--all`: no limits in the text report (every rule, location and finding in full). */
  all?: boolean;
  /** `--quiet`: the text report lists only critical and error findings, then one summary line. */
  quiet?: boolean;
  /** `--max-lines <n>`: line budget of the text report before its footer. */
  maxLines?: number;
  env?: "build" | "prod";
  engine?: ValidationEngineName;
  packageName?: string | undefined;
  packageVersion?: string | undefined;
  securityUrl?: string | undefined;
}

const VALIDATION_ENGINES: readonly ValidationEngineName[] = ["custom", "zod", "valibot", "arktype"];
function isValidationEngine(value: string | undefined): value is ValidationEngineName {
  return VALIDATION_ENGINES.some((engine) => engine === value);
}

/**
 * Expand a leading `~` (shells such as PowerShell/cmd leave it untouched) and make sure the
 * project root is an existing directory, so a typo fails fast instead of producing a bogus report.
 */
export function resolveProjectRoot(raw: string): string {
  const expanded = raw === "~" || /^~[\\/]/.test(raw) ? resolve(homedir(), raw.slice(2)) : resolve(raw);
  if (!existsSync(expanded) || !statSync(expanded).isDirectory()) {
    throw new Error(`Project path not found or not a directory: ${expanded}`);
  }
  return expanded;
}

/** A bare argument (not a flag) that is an existing directory or is written like a path (`./app`, `..\\app`, `~/app`, `a/b`). */
function looksLikeDirectory(arg: string): boolean {
  if (arg === "" || arg.startsWith("-")) return false;
  if (/^(\.{1,2}|~)([\\/]|$)|[\\/]/.test(arg)) return true;
  try {
    return statSync(arg).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The warning for a positional path that `parseArgs` did not use.
 *
 * @param path - The ignored argument as typed
 * @returns A one-line message
 */
export function ignoredPathWarning(path: string): string {
  return `Ignoring '${path}'; use -p <path> to choose the project`;
}

const COMMAND_WORDS: ReadonlyMap<string, NonNullable<ExtendedCliOptions["command"]>> = new Map([
  ["resolve", "resolve"],
  ["audit", "audit"],
  ["agent", "agent"],
  ["context", "context"],
  ["tool-schema", "tool-schema"],
]);

/** Applies a flag to `options`; `value` is the next argument. Returns how many extra arguments it consumed. */
type FlagHandler = (options: ExtendedCliOptions, value: string | undefined) => number;

/** A flag that takes no value. */
const switchFlag = (apply: (options: ExtendedCliOptions) => void): FlagHandler => (options) => {
  apply(options);
  return 0;
};

/** Handlers of flags that take a value, so `--flag=value` can be split and a value is never taken for a command. */
const VALUE_HANDLERS = new WeakSet<FlagHandler>();

/** A flag that always consumes the next argument. */
const valueFlag = (apply: (options: ExtendedCliOptions, value: string | undefined) => void): FlagHandler => {
  const handler: FlagHandler = (options, value) => {
    apply(options, value);
    return 1;
  };
  VALUE_HANDLERS.add(handler);
  return handler;
};

/** Exits the process; typed as returning so callers keep parsing if `exit` is stubbed (as in tests). */
function exitProcess(code: number): void {
  process.exit(code);
}

function showHelp(options: ExtendedCliOptions): number {
  printHelp(options.command === "resolve" ? "resolve" : "audit");
  exitProcess(0);
  return 0;
}

/** `--version` means "package version" for `resolve` and "print the CLI version" for `audit`. */
function handleVersion(options: ExtendedCliOptions, value: string | undefined): number {
  if (options.command === "resolve") {
    options.packageVersion = value;
    return 1;
  }
  if (options.command === "audit") {
    console.log(`Muraqib Core v${readPackageVersion()}`);
    exitProcess(0);
  }
  return 0;
}

/** The `--fail-on` flag name; shared so the entry point can refuse it next to workflow-runner flags. */
export const FAIL_ON_FLAG = "--fail-on";

/** The `--baseline <file>` flag name; shared so the entry point can refuse it for commands that do not support it. */
export const BASELINE_FLAG = "--baseline";

/** The `--update-baseline` flag name. */
export const UPDATE_BASELINE_FLAG = "--update-baseline";

/** The `--no-ignore` flag name. */
export const NO_IGNORE_FLAG = "--no-ignore";

/** The `--workspaces` flag name; shared so the entry point can refuse it next to workflow-runner flags. */
export const WORKSPACES_FLAG = "--workspaces";

/** The `--prune` flag name. */
export const PRUNE_FLAG = "--prune";

const FLAG_HANDLERS: ReadonlyMap<string, FlagHandler> = new Map<string, FlagHandler>([
  ["--json", switchFlag((o) => { o.format = "json"; })],
  ["--report", switchFlag((o) => { o.format = "md"; })],
  ["--interactive", switchFlag((o) => { o.interactive = true; })],
  ["-i", switchFlag((o) => { o.interactive = true; })],
  ["--no-interactive", switchFlag((o) => { o.interactive = false; })],
  ["--docker-native", switchFlag((o) => { o.dockerNative = true; })],
  ["--verbose", switchFlag((o) => { o.verbose = true; })],
  ["-v", switchFlag((o) => { o.verbose = true; })],
  ["--fail-on-warning", switchFlag((o) => { o.failOnWarning = true; })],
  [FAIL_ON_FLAG, valueFlag(setFailOn)],
  [BASELINE_FLAG, valueFlag((o, value) => { o.baseline = value; })],
  [UPDATE_BASELINE_FLAG, switchFlag((o) => { o.updateBaseline = true; })],
  [PRUNE_FLAG, switchFlag((o) => { o.pruneBaseline = true; })],
  [NO_IGNORE_FLAG, switchFlag((o) => { o.noIgnore = true; })],
  [WORKSPACES_FLAG, switchFlag((o) => { o.workspaces = true; })],
  ["--osv", switchFlag((o) => { o.osv = true; })],
  ["--docker", switchFlag((o) => { o.docker = true; })],
  ["--ai-advisory", switchFlag((o) => { o.aiAdvisory = true; })],
  ["--all", switchFlag((o) => { o.all = true; })],
  ["--quiet", switchFlag((o) => { o.quiet = true; })],
  ["-q", switchFlag((o) => { o.quiet = true; })],
  ["--max-lines", valueFlag(setMaxLines)],
  ["--max-issues", valueFlag((o, value) => {
    const n = Number.parseInt(value ?? "", 10);
    if (Number.isInteger(n) && n >= 0) o.maxIssues = n;
  })],
  ["--format", formatFlag],
  ["-f", formatFlag],
  ["--output", valueFlag((o, value) => { o.output = value; })],
  ["-o", valueFlag((o, value) => { o.output = value; })],
  ["--project", valueFlag((o, value) => { o.projectRoot = nonEmpty(value, process.cwd()); })],
  ["-p", valueFlag((o, value) => { o.projectRoot = nonEmpty(value, process.cwd()); })],
  ["--modules", valueFlag((o, value) => { o.modules = value?.split(",") ?? []; })],
  ["-m", valueFlag((o, value) => { o.modules = value?.split(",") ?? []; })],
  ["--skip-modules", valueFlag((o, value) => { o.skipModules = value?.split(",") ?? []; })],
  ["--security-url", valueFlag((o, value) => { o.securityUrl = value; })],
  ["--env", valueFlag(setEnvMode)],
  ["-e", valueFlag(setEnvMode)],
  ["--engine", valueFlag(setEngine)],
  ["--package", valueFlag((o, value) => { o.packageName = value; })],
  ["--version", handleVersion],
  ["--help", showHelp],
  ["-h", showHelp],
]);

const OUTPUT_FORMATS: readonly OutputFormat[] = ["json", "text", "html", "csv", "md", "sarif"];

/** `--format` consumes its value only when it is a known format (`markdown` is an alias of `md`). */
function formatFlag(options: ExtendedCliOptions, value: string | undefined): number {
  const format = value === "markdown" ? "md" : OUTPUT_FORMATS.find((candidate) => candidate === value);
  if (format === undefined) {
    if (value === undefined || value === "" || value.startsWith("-")) return 0;
    throw new UsageError(usageMessage(`Unknown format '${value}'. Expected one of: ${OUTPUT_FORMATS.join(", ")}.`));
  }
  options.format = format;
  return 1;
}

/** `--max-lines` needs a whole number of at least {@link MIN_MAX_LINES}; anything else is an error, not silently ignored. */
function setMaxLines(options: ExtendedCliOptions, value: string | undefined): void {
  const n = /^\d+$/.test(value ?? "") ? Number.parseInt(value ?? "", 10) : Number.NaN;
  if (!Number.isInteger(n) || n < MIN_MAX_LINES) {
    throw new Error(`Invalid --max-lines '${value ?? ""}'. Expected a whole number of at least ${MIN_MAX_LINES}.`);
  }
  options.maxLines = n;
}

/**
 * Refuses `--baseline` / `--update-baseline` for a command other than `audit`, which would otherwise ignore them
 * and let a CI step pass without the gate it asked for.
 *
 * @param command - The parsed command
 * @param options - The parsed options
 * @throws UsageError naming the flags
 */
export function assertBaselineSupported(command: NonNullable<ExtendedCliOptions["command"]>, options: ExtendedCliOptions): void {
  if (command !== "audit" && (options.baseline !== undefined || options.updateBaseline === true || options.pruneBaseline === true)) {
    throw new UsageError(usageMessage(`${BASELINE_FLAG}, ${UPDATE_BASELINE_FLAG} and ${PRUNE_FLAG} only apply to 'muraqib audit'.`));
  }
}

/**
 * The notice for `--ai-advisory` given to something that has no AI step, so it is never ignored without a word.
 *
 * @param target - What was run, for example `muraqib resolve`
 * @returns The line to print on stderr
 */
export function aiAdvisoryIgnoredNotice(target: string): string {
  return `[muraqib] --ai-advisory was ignored: ${target} has no AI step. It only applies to 'muraqib audit' and 'muraqib agent'.`;
}

/** What `muraqib audit` can run: the default guards, the opt-in and URL-based ones, and the scan layer. */
const AUDIT_MODULES: readonly string[] = [
  ...KNOWN_MODULES,
  "sql-injection-guard",
  "security-guard",
  "network-latency-guard",
  "bundle-budget-guard",
  "http-optimizer-guard",
  "render-blocking-guard",
  "cache-performance-guard",
  "env-guard",
  "scan",
];

/** A module filter that matches nothing would run no check and pass, so a mistyped name is an error. */
function assertKnownModules(options: ExtendedCliOptions): void {
  const problem = unknownModuleMessage([...(options.modules ?? []), ...(options.skipModules ?? [])].filter((value) => value.trim() !== ""), AUDIT_MODULES);
  if (problem !== undefined) throw new UsageError(usageMessage(problem));
}

/** Rejects flag combinations that contradict each other; the flags are checked after the whole line is read. */
function assertCompatibleFlags(options: ExtendedCliOptions): void {
  if (options.all === true && options.maxLines !== undefined) {
    throw new Error("--all lists everything and cannot be combined with --max-lines.");
  }
  if (options.pruneBaseline === true && options.updateBaseline === true) {
    throw new UsageError(usageMessage(`${PRUNE_FLAG} only removes findings that no longer occur; ${UPDATE_BASELINE_FLAG} records every current finding. Use one of them.`));
  }
  if (options.pruneBaseline === true && options.baseline === undefined) {
    throw new UsageError(usageMessage(`${PRUNE_FLAG} needs ${BASELINE_FLAG} <file>: it shrinks that file.`));
  }
}

/** `--fail-on` needs one of the severity levels; anything else is a usage error (exit 2) listing the valid ones. */
function setFailOn(options: ExtendedCliOptions, value: string | undefined): void {
  if (!isFailOnLevel(value)) {
    const typed = value ?? "";
    throw new UsageError(usageMessage(
      `Invalid --fail-on '${typed}'. Expected one of: ${FAIL_ON_LEVELS.join(", ")}.`,
      closestName(typed, FAIL_ON_LEVELS),
    ));
  }
  options.failOn = value;
}

function setEnvMode(options: ExtendedCliOptions, value: string | undefined): void {
  if (value !== "build" && value !== "prod") {
    throw new Error(`Invalid environment mode '${value ?? ""}'. Expected 'build' or 'prod'.`);
  }
  options.env = value;
}

function setEngine(options: ExtendedCliOptions, value: string | undefined): void {
  if (!isValidationEngine(value)) {
    throw new Error(`Invalid validation engine '${value ?? ""}'. Expected one of: ${VALIDATION_ENGINES.join(", ")}.`);
  }
  options.engine = value;
}

export function parseArgs(args: string[]): ExtendedCliOptions {
  const options: ExtendedCliOptions = {
    format: "text",
    verbose: false,
    failOnWarning: false,
    command: "audit",
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    const command = COMMAND_WORDS.get(arg);
    if (command) {
      options.command = command;
      continue;
    }
    const handler = FLAG_HANDLERS.get(arg);
    if (handler === undefined) {
      if (looksLikeDirectory(arg)) (options.ignoredPaths ??= []).push(arg);
      continue;
    }
    i += handler(options, args[i + 1]);
  }

  assertCompatibleFlags(options);
  assertKnownModules(options);
  options.projectRoot ||= process.cwd();
  return options;
}

/** Switches of the 13-module workflow runner (`src/cli/audit-cli.ts`); `src/cli/index.ts` routes to it by these names. */
const WORKFLOW_SWITCHES: readonly string[] = [
  CLI_FLAGS.SKIP_ENV,
  CLI_FLAGS.SKIP_NETWORK,
  CLI_FLAGS.SKIP_MEMORY,
  CLI_FLAGS.SKIP_SECURITY,
  CLI_FLAGS.SKIP_DEAD_CODE,
  CLI_FLAGS.SKIP_DEPENDENCIES,
  CLI_FLAGS.SKIP_ASYNC,
  CLI_FLAGS.SKIP_CONFIG,
  CLI_FLAGS.SKIP_PERFORMANCE,
  CLI_FLAGS.SKIP_OPTIMIZER,
  CLI_FLAGS.SKIP_RENDER_BLOCKING,
  CLI_FLAGS.SILENT,
  CLI_FLAGS.SAFE,
  CLI_FLAGS.UPGRADE,
];

/** Workflow flags that take a value (`--security-url` is also in the main flag table). */
const WORKFLOW_VALUE_FLAGS: readonly string[] = [CLI_FLAGS.URL, CLI_FLAGS.PATH, CLI_FLAGS.SCHEDULE, CLI_FLAGS.PRESETS];

/** Every flag name `muraqib` accepts, for the checks below; `parseArgs` and the workflow runner read their own. */
export const KNOWN_FLAGS: readonly string[] = [...FLAG_HANDLERS.keys(), ...WORKFLOW_SWITCHES, ...WORKFLOW_VALUE_FLAGS];

/** Commands `src/cli/index.ts` routes by the first argument, before `parseArgs`; anywhere else they would only be ignored. */
const FIRST_ONLY_COMMANDS: readonly string[] = ["image", "runtime", "hook", "ai"];

const KNOWN_COMMANDS: readonly string[] = [...COMMAND_WORDS.keys(), ...FIRST_ONLY_COMMANDS];

/** Whether `--name` takes a value, for splitting `--name=value`. `--version` takes one only after `resolve`, so it is left out. */
function takesValue(name: string): boolean {
  if (name === "--version") return false;
  if (name === "--format") return true;
  if (WORKFLOW_VALUE_FLAGS.includes(name)) return true;
  const handler = FLAG_HANDLERS.get(name);
  return handler !== undefined && VALUE_HANDLERS.has(handler);
}

/**
 * Split `--flag=value` into `--flag`, `value` for flags that take a value, so every parser downstream sees the
 * `--flag value` form (the main parser and `getArg` of the workflow runner only know that one).
 *
 * @param args - Arguments as typed
 * @returns The same arguments, with inline values split off
 */
export function expandInlineValues(args: readonly string[]): string[] {
  return args.flatMap((arg) => {
    const eq = arg.indexOf("=");
    if (!arg.startsWith("--") || eq < 0 || !takesValue(arg.slice(0, eq))) return [arg];
    return [arg.slice(0, eq), arg.slice(eq + 1)];
  });
}

/** Edit distance, for the "Did you mean" hint. */
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const substitution = (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
      row.push(Math.min(substitution, (previous[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1));
    }
    previous = row;
  }
  return previous[b.length] ?? 0;
}

/** The known name closest to `typed`, when it is close enough to be a typo (at most 2 edits, and under half the name). */
function closestName(typed: string, known: readonly string[]): string | undefined {
  const limit = Math.min(2, Math.floor(typed.length / 2));
  let best: { name: string; distance: number } | undefined;
  for (const name of known) {
    const distance = editDistance(typed, name);
    if (distance <= limit && (best === undefined || distance < best.distance)) best = { name, distance };
  }
  return best?.name;
}

/**
 * Throw a {@link UsageError} for the first argument `muraqib` does not know: an option that is not in the flag
 * table, or a word that is neither a command nor a directory (a directory only gets the warning from `parseArgs`).
 * Values of flags that take one are skipped, `-h`/`--help` and a printing `--version` end the check because
 * `parseArgs` exits at them, and an empty argument (an unset shell variable) is ignored.
 *
 * @param args - Arguments with inline values already split by {@link expandInlineValues}
 * @throws UsageError naming the argument, with a suggestion when it looks like a typo
 */
export function assertKnownArguments(args: readonly string[]): void {
  let command: ExtendedCliOptions["command"] = "audit";
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "") continue;
    const word = COMMAND_WORDS.get(arg);
    if (word !== undefined) {
      command = word;
    } else if (arg === "-h" || arg === "--help" || (arg === "--version" && command !== "resolve")) {
      return;
    } else if (arg === "--version" || arg === "--format" || arg === "-f" || takesValue(arg)) {
      // `--format` accepts only a known format in `parseArgs`; the check does not judge the value, so it never reads it as a command
      i += 1;
    } else if (WORKFLOW_SWITCHES.includes(arg) || FLAG_HANDLERS.has(arg)) {
      continue;
    } else if (arg.startsWith("-")) {
      throw new UsageError(usageMessage(`Unknown argument: ${arg}`, closestName(arg, KNOWN_FLAGS.filter((flag) => flag.startsWith("--")))));
    } else if (FIRST_ONLY_COMMANDS.includes(arg)) {
      throw new UsageError(usageMessage(`'${arg}' must be the first argument: muraqib ${arg} [options]`));
    } else if (!looksLikeDirectory(arg)) {
      throw new UsageError(usageMessage(`Unknown command: ${arg}`, closestName(arg, KNOWN_COMMANDS)));
    }
  }
}
