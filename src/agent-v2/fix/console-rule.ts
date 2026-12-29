import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { commandEnv } from "./command-check.js";
import { detectLinters } from "./lint-gate.js";

/** The console method a logging handler may use in a file, or `forbidden` when the project's lint allows none. */
export type ConsoleMethod = "error" | "warn" | "forbidden";

/** Time limit of one `eslint --print-config`, and the largest configuration read from it. */
// Loading ESLint cold on a slow Windows machine can take longer than 30 s, and then the rule reads as not set
const PRINT_CONFIG_TIMEOUT_MS = 90_000;
const PRINT_CONFIG_MAX_BYTES = 16_777_216;

/**
 * Reads the `no-console` entry of a resolved ESLint configuration (`2`, `"warn"`, `[2, { allow: ["warn"] }]`).
 * `console.error` is preferred, `console.warn` is used when only that is allowed; `info`, `log` and `debug` are not
 * places for an error. A warning counts too: the lint gate rejects a fix that adds one.
 *
 * @param rule - The value of `rules["no-console"]`
 * @returns The method to use
 */
export function consoleMethodOfRule(rule: unknown): ConsoleMethod {
  const [severity, options] = (Array.isArray(rule) ? rule : [rule]) as unknown[];
  if (severity === undefined || severity === 0 || severity === "off") return "error";
  const allow = typeof options === "object" && options !== null && "allow" in options && Array.isArray(options.allow) ? (options.allow as unknown[]) : [];
  if (allow.includes("error")) return "error";
  return allow.includes("warn") ? "warn" : "forbidden";
}

function printedRule(projectRoot: string, eslint: string, file: string): unknown {
  // `--print-config` only resolves the configuration; nothing is linted or written. No shell, so the name is data.
  const run = spawnSync(process.execPath, [eslint, "--print-config", file], {
    cwd: projectRoot,
    env: commandEnv(),
    encoding: "utf-8",
    timeout: PRINT_CONFIG_TIMEOUT_MS,
    maxBuffer: PRINT_CONFIG_MAX_BYTES,
    windowsHide: true,
  });
  if (run.status !== 0) return undefined;
  try {
    return (JSON.parse(run.stdout) as { rules?: Record<string, unknown> }).rules?.["no-console"];
  } catch {
    // An ignored file prints `undefined`: no rule applies to it.
    return undefined;
  }
}

/**
 * Asks the project's own ESLint which console method each file may use. It runs the project's ESLint configuration,
 * so only commands that already run project code use it. Without a local ESLint and config, or when ESLint cannot say,
 * the answer is `error` and the lint gate still judges the fix.
 *
 * @param projectRoot - The real project (its `node_modules` holds ESLint)
 * @returns A lookup by project-relative file, cached per file
 */
export function consoleMethodLookup(projectRoot: string): (file: string) => ConsoleMethod {
  const eslint = join(projectRoot, "node_modules", "eslint", "bin", "eslint.js");
  const usable = detectLinters(projectRoot).tools.includes("eslint") && existsSync(eslint);
  const known = new Map<string, ConsoleMethod>();
  return (file) => {
    let method = known.get(file);
    if (method === undefined) {
      method = usable ? consoleMethodOfRule(printedRule(projectRoot, eslint, file)) : "error";
      known.set(file, method);
    }
    return method;
  };
}
