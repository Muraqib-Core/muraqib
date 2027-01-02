import { describeLayers } from "./fix/capabilities.js";
import type { AgentPlan } from "./types.js";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { installAsciiOutput } from "../shared/ascii.js";
import { formatPlanJson, formatPlanText } from "./format.js";
import { runAskCli } from "./ask/cli.js";
import { runEvalCli } from "./eval-cli.js";
import { runFixCli } from "./fix-cli.js";
import { runRunCli } from "./run-cli.js";
import { runPrDescriptionCli } from "./pr-description-cli.js";
import { runAgent } from "./loop.js";
import { DEFAULT_LANG, type ExplainLang } from "./explain/config.js";
import { explainPlan } from "./explain/explainer.js";
import { unknownModuleMessage } from "./modules.js";

const USAGE = `Usage: muraqib-agent <run|ask|plan|fix|pr-description|eval> [options]   (each command has its own: muraqib-agent <command> --help)

  muraqib-agent run [options]           the whole loop: plan, verified fixes, one question, apply on a new branch, re-audit, report
  muraqib-agent ask "<request>"         a model picks the tools, you approve each change (needs your own Gemini key)
  muraqib-agent plan [options]          what to fix first (read-only)
  muraqib-agent fix [options]           verified fixes: a patch file (default) or --apply on a new branch
  muraqib-agent pr-description [opts]   a PR description written from the real verification result
  muraqib-agent eval [--json]           run the fixers on the built-in projects with known problems

Options of plan:
  --project <path>   Project root (default: current directory)
  --json             Print the plan as JSON instead of text (always complete)
  --all              List info-level steps and UNUSED_EXPORT too (text only; they are hidden by default and counted)
  --max-steps <n>    Keep only the first n steps
  --module <name>    Limit the audit to a module, or a part of its name such as "secret" (repeatable; an unknown name is an error)
  --explain          Add explanations (uses Gemini if GEMINI_API_KEY is set, built-in text otherwise)
  --lang <ar|en>     Language of the explanations (default: en)
  --explain-top <n>  Explain only the top n steps (default: 10)
  --osv              Also list dependency advisories (OSV, uses the network). Manual steps only
  --docker           Also list Docker findings from the scan layer. Manual steps only
  -h, --help         Show this help

Exit codes: 0 plan produced, 2 usage error, 3 audit could not run.
`;

interface ParsedArgs {
  project: string;
  json: boolean;
  all: boolean;
  maxSteps?: number;
  explain: boolean;
  lang: ExplainLang;
  /** True when `--lang` was typed. */
  langGiven?: boolean;
  explainTop?: number;
  modules: string[];
  osv: boolean;
  docker: boolean;
}

/** The flags that take no value; false when `arg` is another flag. */
function applySwitch(parsed: ParsedArgs, arg: string | undefined): boolean {
  if (arg === "--json") parsed.json = true;
  else if (arg === "--all") parsed.all = true;
  else if (arg === "--osv") parsed.osv = true;
  else if (arg === "--docker") parsed.docker = true;
  else if (arg === "--explain") parsed.explain = true;
  else return false;
  return true;
}

function parseArgs(args: readonly string[]): ParsedArgs | string {
  const parsed: ParsedArgs = { project: process.cwd(), json: false, all: false, modules: [], explain: false, lang: DEFAULT_LANG, osv: false, docker: false };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const value = (): string | undefined => {
      i += 1;
      return args[i];
    };
    if (applySwitch(parsed, arg)) continue;
    if (arg === "--lang") {
      const v = value();
      if (v !== "ar" && v !== "en") return "--lang must be ar or en";
      parsed.lang = v;
      parsed.langGiven = true;
    } else if (arg === "--explain-top") {
      const n = Number(value());
      if (!Number.isInteger(n) || n < 0) return "--explain-top needs a non-negative integer";
      parsed.explainTop = n;
    } else if (arg === "--project") {
      const v = value();
      if (v === undefined) return "--project needs a path";
      parsed.project = resolve(v);
    } else if (arg === "--module") {
      const v = value();
      if (v === undefined) return "--module needs a name";
      parsed.modules.push(v);
    } else if (arg === "--max-steps") {
      const n = Number(value());
      if (!Number.isInteger(n) || n < 0) return "--max-steps needs a non-negative integer";
      parsed.maxSteps = n;
    } else return `Unknown argument: ${arg ?? ""}`;
  }
  return parsed;
}

/** A usage error found before the audit starts: bad arguments, an unknown module or a missing folder. */
function planUsageProblem(parsed: ParsedArgs): { message: string } | undefined {
  const moduleProblem = unknownModuleMessage(parsed.modules);
  if (moduleProblem !== undefined) return { message: moduleProblem };
  if (!existsSync(parsed.project) || !statSync(parsed.project).isDirectory()) {
    return { message: `Project path not found or not a directory: ${parsed.project}` };
  }
  return undefined;
}

/**
 * What to say on stderr about `--explain`: why no model wrote the explanations, or that a flag which only shapes them was
 * given without it. The text report already carries the note, so only a JSON run (or a failed audit) repeats it here.
 */
function explainNotice(parsed: ParsedArgs, plan: AgentPlan): string | undefined {
  if (!parsed.explain) {
    return parsed.explainTop === undefined && !parsed.langGiven ? undefined : "--lang and --explain-top have no effect without --explain.";
  }
  if (!plan.ok) return "nothing was explained and nothing was sent, because the audit could not run.";
  return parsed.json ? plan.explainer?.notice : undefined;
}

/** `muraqib-agent plan`: returns the process exit code. */
async function runPlanCli(args: readonly string[]): Promise<number> {
  if (args.includes("-h") || args.includes("--help")) {
    process.stdout.write(USAGE);
    return 0;
  }
  const parsed = parseArgs(args);
  if (typeof parsed === "string") {
    process.stderr.write(`${parsed}\n${USAGE}`);
    return 2;
  }
  const problem = planUsageProblem(parsed);
  if (problem !== undefined) {
    process.stderr.write(`${problem.message}\n`);
    return 2;
  }
  const { plan } = await runAgent("plan", {
    projectRoot: parsed.project,
    modules: parsed.modules.length > 0 ? parsed.modules : undefined,
    maxSteps: parsed.maxSteps,
    osv: parsed.osv,
    docker: parsed.docker,
  });
  const finalPlan = parsed.explain && plan.ok ? await explainPlan(plan, { lang: parsed.lang, top: parsed.explainTop }) : plan;
  const shown = parsed.json && finalPlan.ok ? { ...finalPlan, verification: describeLayers(parsed.project) } : finalPlan;
  process.stdout.write(parsed.json ? formatPlanJson(shown) : formatPlanText(finalPlan, { all: parsed.all }));
  const unexplained = explainNotice(parsed, finalPlan);
  if (unexplained !== undefined) process.stderr.write(`[muraqib] AI explain: ${unexplained}\n`);
  return plan.ok ? 0 : 3;
}

/** CLI entry for `muraqib-agent`. Returns the process exit code; writes the plan to stdout. */
export async function runAgentCli(args: readonly string[]): Promise<number> {
  installAsciiOutput(args);
  const [command, ...rest] = args;
  if (command === undefined || command === "-h" || command === "--help") {
    process.stdout.write(USAGE);
    return command === undefined ? 2 : 0;
  }
  if (command === "run") return runRunCli(rest);
  if (command === "ask") return runAskCli(rest);
  if (command === "plan") return runPlanCli(rest);
  if (command === "fix") return runFixCli(rest);
  if (command === "pr-description") return runPrDescriptionCli(rest);
  if (command === "eval") return runEvalCli(rest);
  process.stderr.write(`Unknown command: ${command}\n${USAGE}`);
  return 2;
}
