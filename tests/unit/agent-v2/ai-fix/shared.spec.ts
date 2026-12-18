import { rmSync } from "node:fs";
import { afterEach, describe, expect, test, vi } from "vitest";
import { noticeBeforeAiFixSend, resetAiFixNoticeForTests } from "../../../../src/ai/gemini-client.js";
import * as logger from "../../../../src/shared/logger.js";
import { CommandChecker, newErrorLines } from "../../../../src/agent-v2/fix/command-check.js";
import { FALLBACK_MODELS, GEMINI_MODEL, candidateModels } from "../../../../src/agent-v2/explain/config.js";
import { MODEL_HELP, describeGeminiError, isModelNotFound } from "../../../../src/agent-v2/explain/gemini.js";
import { nodeCmd } from "../fix/command-helpers.js";
import { fixOf, put, tmp } from "../fix/helpers.js";

const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  resetAiFixNoticeForTests();
  roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true }));
});

describe("model names", () => {
  test("the default is followed by the fallbacks; an explicit choice stands alone", () => {
    expect(candidateModels({})).toEqual([GEMINI_MODEL, ...FALLBACK_MODELS]);
    expect(candidateModels({ MURAQIB_AGENT_MODEL: "gemini-x" })).toEqual(["gemini-x"]);
    expect(candidateModels({ MURAQIB_AGENT_MODEL: "bad name!" })).toEqual([GEMINI_MODEL, ...FALLBACK_MODELS]);
  });

  test("a 404 is recognised and its message says how to set MURAQIB_AGENT_MODEL in bash and PowerShell", () => {
    const error = Object.assign(new Error("x"), { status: 404 });
    expect(isModelNotFound(error)).toBe(true);
    expect(isModelNotFound(new Error("got 404 NOT_FOUND"))).toBe(true);
    expect(isModelNotFound(new Error("other"))).toBe(false);
    expect(isModelNotFound("text")).toBe(false);
    const text = describeGeminiError(error);
    expect(text).toContain("HTTP 404");
    expect(text).toContain(MODEL_HELP);
    expect(MODEL_HELP).toContain("export MURAQIB_AI_MODEL=");
    expect(MODEL_HELP).toContain("MURAQIB_AGENT_MODEL is the older name");
    expect(MODEL_HELP).toContain("$env:MURAQIB_AI_MODEL");
  });
});

describe("the notice before code is sent", () => {
  test("names what is sent, the free-tier training warning, and prints once", () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    noticeBeforeAiFixSend("1 code snippet from src/a.ts");
    noticeBeforeAiFixSend("again");
    expect(warn).toHaveBeenCalledTimes(1);
    const text = String(warn.mock.calls[0]?.[0]);
    expect(text).toContain("1 code snippet from src/a.ts");
    expect(text).toContain("Google may use submitted data to improve its products");
    expect(text).toContain("no .env file");
  });
});

describe("CommandChecker for the AI step", () => {
  const dir = (): string => {
    const d = tmp("agent-v2-cc-");
    roots.push(d);
    put(d, "flag.txt", "off\n");
    return d;
  };

  test("newErrorLines drops what was already there", () => {
    expect(newErrorLines(["a", "b"], ["b", "c"])).toEqual(["c"]);
  });

  test("strictBaseline rejects a command that already fails instead of skipping it", async () => {
    const d = dir();
    const failing = nodeCmd("process.exit(1)");
    const strict = new CommandChecker({ commands: [failing], timeoutMs: 30_000, projectRoot: d, strictBaseline: true });
    expect(await strict.check(d, fixOf())).toMatchObject({ ok: false, reason: expect.stringContaining("already fails before the change") });
    const lenient = new CommandChecker({ commands: [failing], timeoutMs: 30_000, projectRoot: d });
    expect(await lenient.check(d, fixOf())).toMatchObject({ ok: true });
  });

  test("measureErrors applies the edits to a copy and returns the diagnostics", async () => {
    const d = dir();
    const printer = nodeCmd("const on=require('fs').readFileSync('flag.txt','utf8').trim()==='on';if(on){console.log('a.ts(1,1): error TS7006: x');process.exit(1)}");
    const checker = new CommandChecker({ commands: [], timeoutMs: 30_000, projectRoot: d });
    expect(await checker.measureErrors(d, [], printer)).toEqual({ ok: true, lines: [] });
    expect(await checker.measureErrors(d, [{ file: "flag.txt", content: "on\n" }], printer)).toEqual({ ok: true, lines: ["a.ts(1,1): error TS7006: x"] });
    expect(await checker.measureErrors(d, [], nodeCmd("process.exit(2)"))).toMatchObject({ ok: false });
  });
});
