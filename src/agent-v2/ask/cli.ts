import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { describeGeminiError } from "../../ai/gemini-errors.js";
import { escapeBlock, escapeControls } from "../../utils/safe-output.js";
import { createGeminiChat } from "./gemini.js";
import { MAX_TURNS, runLoop, type LoopResult } from "./loop.js";
import { AskTools, TOOL_SPECS, type ReportEntry } from "./tools.js";
import { defaultTracePath, fileTrace } from "./trace.js";
import type { ChatModel } from "./types.js";

const USAGE = `Usage: muraqib-agent ask "<request>" [options]

A model (Gemini, on YOUR key in GEMINI_API_KEY) reads your request and picks the tools: audit, propose_fix,
apply_fix. Nothing is written until you type y for that change; approved changes go on a new git branch.
The result table at the end comes from the checks, not from the model.

  --project <path>   Project root (default: current directory)
  --max-turns <n>    Fewer model requests than the limit of ${MAX_TURNS}
  --trace <file>     Where to write the step-by-step trace (default: the muraqib-agent cache folder)
  -h, --help         Show this help

Sent to Gemini: your request and, for findings, their id, code, title, file path and line. No file contents (a question about a call may quote the call).
Preparing a fix runs your project's own checks (tsc, lint, npm test) on a copy, like muraqib-agent fix.

Exit codes: 0 the model answered, 1 the model failed or the turn limit was reached, 2 usage error.
`;

/** The terminal and the model, replaceable in tests. */
export interface AskIo {
  out: (text: string) => void;
  err: (text: string) => void;
  /** Asks a yes/no question; `undefined` when there is nobody to ask. */
  confirm: ((question: string) => Promise<boolean>) | undefined;
  env: NodeJS.ProcessEnv;
  createModel: (apiKey: string) => Promise<ChatModel>;
}

async function confirmAtTerminal(question: string): Promise<boolean> {
  const terminal = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await terminal.question(question)).trim().toLowerCase() === "y";
  } finally {
    terminal.close();
  }
}

function defaultIo(): AskIo {
  return {
    out: (text) => void process.stdout.write(text),
    err: (text) => void process.stderr.write(text),
    confirm: process.stdin.isTTY ? confirmAtTerminal : undefined,
    env: process.env,
    createModel: (apiKey) => createGeminiChat(apiKey, TOOL_SPECS),
  };
}

interface Parsed {
  request: string;
  project: string;
  maxTurns: number;
  trace?: string;
}

function parse(args: readonly string[]): Parsed | string {
  const parsed: Parsed = { request: "", project: process.cwd(), maxTurns: MAX_TURNS };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (arg === "--project" || arg === "--trace" || arg === "--max-turns") {
      const value = args[(i += 1)];
      if (value === undefined) return `${arg} needs a value`;
      if (arg === "--project") parsed.project = resolve(value);
      else if (arg === "--trace") parsed.trace = resolve(value);
      else {
        const turns = Number(value);
        if (!Number.isInteger(turns) || turns < 1 || turns > MAX_TURNS) return `--max-turns needs a number from 1 to ${MAX_TURNS}`;
        parsed.maxTurns = turns;
      }
    } else if (arg.startsWith("-")) return `Unknown argument: ${arg}`;
    else if (parsed.request === "") parsed.request = arg;
    else return "Put the whole request in one pair of quotes";
  }
  return parsed.request.trim() === "" ? "ask needs a request" : parsed;
}

const STATE_WORDS: Record<ReportEntry["state"], string> = { verified: "VERIFIED", "not-fixed": "NOT FIXED", unverified: "COULD NOT VERIFY" };

function formatOutcome(result: LoopResult, entries: readonly ReportEntry[], branch: string | undefined): string {
  const lines: string[] = [];
  if (result.text !== "") lines.push("", "What the model said (commentary, not checked):", escapeBlock(result.text));
  if (result.stop === "turn-limit") lines.push("", `Stopped at the limit of ${result.turns} model requests. The work may be unfinished.`);
  if (result.stop === "model-error") lines.push("", `The model request failed: ${escapeControls(result.error ?? "unknown error")}`);
  lines.push("", "Result, from the checks:");
  if (entries.length === 0) lines.push("  Nothing was fixed: no fix was proposed.");
  for (const entry of entries) {
    const where = entry.file === undefined ? "" : ` (${entry.file}${entry.line === undefined ? "" : `:${entry.line}`})`;
    lines.push(`  ${STATE_WORDS[entry.state]}  ${escapeControls(entry.title + where)}`, `      ${escapeControls(entry.reasons.join("; "))}`);
  }
  if (branch !== undefined) lines.push("", `Approved changes are uncommitted on branch ${branch}. Review them with git diff.`);
  return `${lines.join("\n")}\n`;
}

/** `muraqib-agent ask`: returns the process exit code. */
export async function runAskCli(args: readonly string[], overrides: Partial<AskIo> = {}): Promise<number> {
  const io: AskIo = { ...defaultIo(), ...overrides };
  if (args.includes("-h") || args.includes("--help")) {
    io.out(USAGE);
    return 0;
  }
  const parsed = parse(args);
  if (typeof parsed === "string") {
    io.err(`${parsed}\n${USAGE}`);
    return 2;
  }
  if (!existsSync(parsed.project) || !statSync(parsed.project).isDirectory()) {
    io.err(`Project path not found or not a directory: ${parsed.project}\n`);
    return 2;
  }
  const apiKey = (io.env.GEMINI_API_KEY ?? io.env.GOOGLE_API_KEY ?? "").trim();
  if (apiKey === "") {
    io.err("ask needs your own Gemini key in GEMINI_API_KEY. Nothing was sent. The other commands work without a key.\n");
    return 2;
  }
  let model: ChatModel;
  try {
    model = await io.createModel(apiKey);
  } catch (error) {
    io.err(`${error instanceof Error ? error.message : "the model could not be created"}\n`);
    return 1;
  }
  const traceFile = parsed.trace ?? defaultTracePath();
  const trace = fileTrace(traceFile, [apiKey], (message) => io.err(`[muraqib] ${message}\n`));
  const confirm = io.confirm;
  const tools = new AskTools({
    projectRoot: parsed.project,
    approve: async (fix, preview) => {
      io.out(`\n${preview}\n`);
      const approved = confirm === undefined ? false : await confirm(`Apply "${escapeControls(fix.title)}"? [y/N] `);
      if (confirm === undefined) io.out("Not applied: there is no terminal to ask.\n");
      trace("approval", { title: fix.title, approved, asked: confirm !== undefined });
      return approved;
    },
  });
  io.err("[muraqib] ask: sending your request and the findings (id, code, title, file path, line) to Gemini. No file contents.\n");
  const result = await runLoop({
    request: parsed.request,
    model,
    trace,
    maxTurns: parsed.maxTurns,
    secrets: [apiKey],
    runTool: (name, toolArgs) => tools.run(name, toolArgs),
    describeError: describeGeminiError,
  });
  const entries = await tools.report();
  trace("verdicts", { stop: result.stop, turns: result.turns, entries, branch: tools.fixBranch });
  io.out(formatOutcome(result, entries, tools.fixBranch));
  io.out(`Trace: ${traceFile}\n`);
  return result.stop === "answered" ? 0 : 1;
}
