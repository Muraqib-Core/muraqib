import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { MAX_CALLS_PER_TURN, MAX_TURNS, runLoop } from "../../../../src/agent-v2/ask/loop.js";
import { ToolError } from "../../../../src/agent-v2/ask/tools.js";
import { fileTrace } from "../../../../src/agent-v2/ask/trace.js";
import { tmp } from "../fix/helpers.js";
import { call, scripted } from "./project.js";

const KEY = ["AIza", "SyTESTKEY0123456789abcdefghij"].join("");
const noTrace = (): void => {};

describe("the loop", () => {
  test("stops at the turn limit", async () => {
    const model = scripted(Array.from({ length: 50 }, () => () => call("audit")));
    const result = await runLoop({ request: "r", model, trace: noTrace, runTool: async () => ({}) });
    expect(result).toMatchObject({ stop: "turn-limit", turns: MAX_TURNS });
    expect(model.seen).toHaveLength(MAX_TURNS);
  });

  test("the limit cannot be raised", async () => {
    const model = scripted(Array.from({ length: 50 }, () => () => call("audit")));
    await runLoop({ request: "r", model, trace: noTrace, runTool: async () => ({}), maxTurns: 500 });
    expect(model.seen).toHaveLength(MAX_TURNS);
  });

  test.each([
    ["a tool error", new ToolError("unknown issueId"), "unknown issueId"],
    ["a crash", new Error("disk on fire"), "The tool failed: disk on fire"],
  ])("%s goes back to the model with isError and the run goes on", async (_name, thrown, message) => {
    const model = scripted([() => call("audit")], "recovered");
    const result = await runLoop({ request: "r", model, trace: noTrace, runTool: async () => Promise.reject(thrown) });
    expect(result).toMatchObject({ stop: "answered", text: "recovered" });
    expect(model.seen[1]?.at(-1)).toMatchObject({ role: "tool", results: [{ isError: true, content: { error: message } }] });
  });

  test("calls over the per-turn limit are refused, not run", async () => {
    let ran = 0;
    const calls = Array.from({ length: MAX_CALLS_PER_TURN + 2 }, (_, i) => ({ id: `${i}`, name: "audit", args: {} }));
    const model = scripted([() => ({ text: "", calls })]);
    await runLoop({ request: "r", model, trace: noTrace, runTool: async () => ({ n: (ran += 1) }) });
    expect(ran).toBe(MAX_CALLS_PER_TURN);
  });

  test("a failing model request ends the run with its error", async () => {
    const model = { next: async () => Promise.reject(new Error("boom")) };
    const result = await runLoop({ request: "r", model, trace: noTrace, runTool: async () => ({}), describeError: () => "safe text" });
    expect(result).toMatchObject({ stop: "model-error", error: "safe text" });
  });

  test("the key reaches neither the model nor the trace", async () => {
    const file = join(tmp("ask-trace-"), "t.jsonl");
    const model = scripted([() => call("audit", { note: KEY })]);
    await runLoop({ request: `use ${KEY}`, model, trace: fileTrace(file, [KEY], () => {}), secrets: [KEY], runTool: async () => ({ leaked: `value ${KEY}`, nested: [{ again: KEY }] }) });
    const sent = JSON.stringify(model.seen.flatMap((h) => h.filter((m) => m.role !== "model")));
    expect(sent).not.toContain(KEY);
    const trace = readFileSync(file, "utf-8");
    expect(trace).not.toContain(KEY);
    expect(trace.trim().split("\n").map((line) => (JSON.parse(line) as { event: string }).event)).toEqual(["request", "model", "tool", "model"]);
  });

  test("an unwritable trace is reported once and does not stop the run", async () => {
    const errors: string[] = [];
    const trace = fileTrace(tmp("ask-trace-dir-"), [], (message) => errors.push(message));
    const result = await runLoop({ request: "r", model: scripted([() => call("audit")]), trace, runTool: async () => ({}) });
    expect(result.stop).toBe("answered");
    expect(errors).toHaveLength(1);
  });
});
