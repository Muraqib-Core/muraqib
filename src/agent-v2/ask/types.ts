/** Types of `muraqib-agent ask`: a model picks tools, the code decides what counts as fixed. */

/** One tool call the model asked for. */
export interface ToolCall {
  id: string;
  name: string;
  args: unknown;
}

/** What the model said in one turn. `raw` is the provider's own message, echoed back on the next request. */
export interface ModelTurn {
  text: string;
  calls: ToolCall[];
  raw?: unknown;
}

/** The answer to one tool call. A failed tool is returned to the model with `isError`, it never stops the program. */
export interface ToolResult {
  id: string;
  name: string;
  content: Record<string, unknown>;
  isError: boolean;
}

/** The conversation so far, provider-neutral. */
export type ChatMessage =
  | { role: "user"; text: string }
  | { role: "model"; turn: ModelTurn }
  | { role: "tool"; results: ToolResult[] };

/** The one capability the loop needs from a model; tests replace it with a script. */
export interface ChatModel {
  next(history: readonly ChatMessage[]): Promise<ModelTurn>;
}

/** What one of the three tools declares to the model. */
export interface ToolSpec {
  name: "audit" | "propose_fix" | "apply_fix";
  description: string;
  parameters: Record<string, unknown>;
}
