import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { buildPrDescription } from "./pr-description.js";
import { applyVerifyFlag } from "./verify-flags.js";
import { writeProjectFile } from "../shared/fs-safe.js";

/** Usage text of `muraqib-agent pr-description`. */
export const PR_USAGE = `Usage: muraqib-agent pr-description [options]

Writes a PR description (problem, solution, testing) from the real verification result.
Nothing in the project is modified.

Options:
  --project <path>         Project root (default: current directory)
  --choose <id>=<option>   Answer a decision (repeatable)
  --verify-cmd <command>   Also run this shell command on the fixed copy (repeatable, in order);
                           a fix is rejected if it passes before the fix and fails after it, and the
                           commands that passed are listed in the description
  --verify-timeout <s>     Time limit per verify command in seconds (default 120)
  --no-lint-gate           Leave the lint layer out (the description then says lint was not checked)
  --no-tsc-gate            Leave the tsc layer out
  --no-test-gate           Leave the test layer out (by default "npm test" runs twice: on the untouched project and
                           on the kept fixes, each limited by --verify-timeout, default 300s)
  --json                   Print { title, body } as JSON
  --out <file>             Write the description to a file instead of stdout
  --osv                    Also list dependency advisories (OSV, uses the network). Manual issues only
  --docker                 Also list Docker findings from the scan layer. Manual issues only

The verification of the fixes is always offline, even with --osv / --docker.
`;

interface PrArgs {
  project: string;
  json: boolean;
  out?: string;
  choices: Map<string, string>;
  verifyCommands: string[];
  verifyTimeoutMs?: number;
  osv: boolean;
  docker: boolean;
  skipLint: boolean;
  skipTsc: boolean;
  skipTests: boolean;
}

/** The flags that leave one verification layer out, and the field each one sets. */
const SKIP_FLAGS: Record<string, string> = { "--no-lint-gate": "skipLint", "--no-tsc-gate": "skipTsc", "--no-test-gate": "skipTests" };

function parsePrArgs(args: readonly string[]): PrArgs | string {
  const parsed: PrArgs = { project: process.cwd(), json: false, choices: new Map(), verifyCommands: [], osv: false, docker: false, skipLint: false, skipTsc: false, skipTests: false };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const next = (): string | undefined => {
      i += 1;
      return args[i];
    };
    if (arg === "--json") parsed.json = true;
    else if (arg === "--osv") parsed.osv = true;
    else if (arg === "--docker") parsed.docker = true;
    else if (arg !== undefined && arg in SKIP_FLAGS) parsed[SKIP_FLAGS[arg] as "skipLint" | "skipTsc" | "skipTests"] = true;
    else if (arg === "--project") {
      const v = next();
      if (v === undefined) return "--project needs a path";
      parsed.project = resolve(v);
    } else if (arg === "--out") {
      const v = next();
      if (v === undefined) return "--out needs a file";
      parsed.out = v;
    } else if (arg === "--choose") {
      const match = /^([^=]+)=(.+)$/.exec(next() ?? "");
      if (match?.[1] === undefined || match[2] === undefined) return "--choose needs <id>=<option>";
      parsed.choices.set(match[1], match[2]);
    } else if (arg === "--verify-cmd" || arg === "--verify-timeout") {
      const problem = applyVerifyFlag(parsed, arg, next());
      if (problem !== undefined) return problem;
    } else return `Unknown argument: ${arg ?? ""}`;
  }
  return parsed;
}

/** `muraqib-agent pr-description`: returns the process exit code (0 done, 2 usage error). */
export async function runPrDescriptionCli(args: readonly string[]): Promise<number> {
  if (args.includes("-h") || args.includes("--help")) {
    process.stdout.write(PR_USAGE);
    return 0;
  }
  const parsed = parsePrArgs(args);
  if (typeof parsed === "string") {
    process.stderr.write(`${parsed}\n${PR_USAGE}`);
    return 2;
  }
  if (!existsSync(parsed.project) || !statSync(parsed.project).isDirectory()) {
    process.stderr.write(`Project path not found or not a directory: ${parsed.project}\n`);
    return 2;
  }
  const description = await buildPrDescription({ projectRoot: parsed.project, choices: parsed.choices, verifyCommands: parsed.verifyCommands, verifyTimeoutMs: parsed.verifyTimeoutMs, scan: { osv: parsed.osv, docker: parsed.docker }, skipLint: parsed.skipLint, skipTypeCheck: parsed.skipTsc, skipTests: parsed.skipTests });
  const text = parsed.json ? `${JSON.stringify(description, null, 2)}\n` : `Title: ${description.title}\n\n${description.body}`;
  if (parsed.out === undefined) process.stdout.write(text);
  else writeProjectFile(parsed.project, resolve(parsed.out), text);
  return 0;
}
