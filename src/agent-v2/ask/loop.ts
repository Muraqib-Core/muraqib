import { redactDeep } from "./safe.js";
import { ToolError } from "./tools.js";
import type { ChatMessage, ChatModel, ToolCall, ToolResult } from "./types.js";
import type { Trace } from "./trace.js";

/** Hard ceiling of model requests in one run. `--max-turns` can only lower it. */
export const MAX_TURNS = 10;
/** Tool calls carried out from one model turn; the rest are answered with an error. */
export const MAX_CALLS_PER_TURN = 5;

/** Why the loop ended. */
export type StopReason = "answered" | "turn-limit" | "model-error";

export interface LoopResult {
  stop: StopReason;
  turns: number;
  /** The model's last text. Commentary only: it is not evidence that anything was fixed. */
  text: string;
  error?: string;
}

export interface LoopOptions {
  request: string;
  model: ChatModel;
  runTool: (name: string, args: unknown) => Promise<Record<string, unknown>>;
  trace: Trace;
  maxTurns?: number | undefined;
  /** Exact values that must never reach the model. */
  secrets?: readonly string[] | undefined;
  /** Text of a model error that is safe to show. */
  describeError?: ((error: unknown) => string) | undefined;
}

async function callTool(call: ToolCall, index: number, options: LoopOptions): Promise<ToolResult> {
  const base = { id: call.id, name: call.name };
  const secrets = options.secrets ?? [];
  if (index >= MAX_CALLS_PER_TURN) return { ...base, isError: true, content: { error: `Only ${MAX_CALLS_PER_TURN} tool calls per turn are carried out. Call it again next turn.` } };
  try {
    return { ...base, isError: false, content: redactDeep(await options.runTool(call.name, call.args), secrets) as Record<string, unknown> };
  } catch (error) {
    const message = error instanceof ToolError ? error.message : `The tool failed: ${error instanceof Error ? error.message : "unknown error"}`;
    return { ...base, isError: true, content: redactDeep({ error: message }, secrets) as Record<string, unknown> };
  }
}

/**
 * Asks the model, runs the tools it picks, returns every result (errors included) and stops when it answers
 * without a tool call, when the turn limit is reached or when the model request fails.
 *
 * @param options - Request, model, tools and trace
 * @returns How it ended
 */
export async function runLoop(options: LoopOptions): Promise<LoopResult> {
  const limit = Math.max(1, Math.min(MAX_TURNS, Math.floor(options.maxTurns ?? MAX_TURNS)));
  const history: ChatMessage[] = [{ role: "user", text: redactDeep(options.request, options.secrets ?? []) as string }];
  options.trace("request", { request: options.request, maxTurns: limit });
  let text = "";
  for (let turns = 1; turns <= limit; turns += 1) {
    let turn;
    try {
      turn = await options.model.next(history);
    } catch (error) {
      const message = options.describeError?.(error) ?? "the model request failed";
      options.trace("model-error", { turn: turns, message });
      return { stop: "model-error", turns, text, error: message };
    }
    text = turn.text === "" ? text : turn.text;
    options.trace("model", { turn: turns, text: turn.text, calls: turn.calls.map(({ name, args }) => ({ name, args })) });
    if (turn.calls.length === 0) return { stop: "answered", turns, text };
    history.push({ role: "model", turn });
    const results: ToolResult[] = [];
    for (const [index, call] of turn.calls.entries()) {
      const result = await callTool(call, index, options);
      options.trace("tool", { turn: turns, name: call.name, args: call.args, is_error: result.isError, result: result.content });
      results.push(result);
    }
    history.push({ role: "tool", results });
  }
  options.trace("turn-limit", { turns: limit });
  return { stop: "turn-limit", turns: limit, text };
}
