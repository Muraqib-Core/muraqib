import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";

const generateContent = vi.fn();
const createGeminiClient = vi.fn();
vi.mock("../../../../src/ai/gemini-client.js", () => ({
  createGeminiClient: (key: string): unknown => createGeminiClient(key),
}));

import { GEMINI_MODEL } from "../../../../src/agent-v2/explain/config.js";
import { createGeminiTextGenerator, isRateLimitError } from "../../../../src/agent-v2/explain/gemini.js";

beforeEach(() => {
  generateContent.mockReset();
  createGeminiClient.mockReset();
  createGeminiClient.mockResolvedValue({ models: { generateContent } });
});

describe("createGeminiTextGenerator", () => {
  test("sends the fixed model and config, returns the text", async () => {
    generateContent.mockResolvedValue({ text: "{\"a\":1}" });
    const fakeKey = ["fake", "key", "123"].join("-");
    const gen = await createGeminiTextGenerator(fakeKey);
    expect(createGeminiClient).toHaveBeenCalledWith(fakeKey);
    expect(await gen.generate({ system: "SYS", prompt: "PROMPT" })).toBe("{\"a\":1}");
    expect(generateContent).toHaveBeenCalledTimes(1);
    const arg = generateContent.mock.calls[0]?.[0] as { model: string; contents: string; config: Record<string, unknown> };
    expect(arg.model).toBe(GEMINI_MODEL);
    expect(arg.contents).toBe("PROMPT");
    expect(arg.config["systemInstruction"]).toBe("SYS");
    expect(arg.config["responseMimeType"]).toBe("application/json");
    expect(arg.config["thinkingConfig"]).toBeUndefined();
    expect(arg.config["maxOutputTokens"]).toBe(4096);
  });

  test("uses the MURAQIB_AGENT_MODEL override", async () => {
    generateContent.mockResolvedValue({ text: "{}" });
    process.env["MURAQIB_AGENT_MODEL"] = "gemini-3.5-flash";
    try {
      const gen = await createGeminiTextGenerator("k");
      await gen.generate({ system: "s", prompt: "p" });
      expect((generateContent.mock.calls[0]?.[0] as { model: string }).model).toBe("gemini-3.5-flash");
    } finally {
      delete process.env["MURAQIB_AGENT_MODEL"];
    }
  });

  test("undefined text becomes an empty string", async () => {
    generateContent.mockResolvedValue({});
    const gen = await createGeminiTextGenerator("k");
    expect(await gen.generate({ system: "s", prompt: "p" })).toBe("");
  });

  test("client creation failure propagates", async () => {
    createGeminiClient.mockRejectedValue(new Error("missing dep"));
    await expect(createGeminiTextGenerator("k")).rejects.toThrow("missing dep");
  });
});

describe("createGeminiTextGenerator model discovery (--explain)", () => {
  const status = (code: number): Error => Object.assign(new Error(`HTTP ${code}`), { status: code });

  test("a 404 on every built-in name falls back to the live model list, and the working model is reused", async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "muraqib-exp-"));
    process.env["MURAQIB_AI_CACHE_DIR"] = cacheDir;
    try {
      const list = vi.fn(async () => (async function* () { yield { name: "models/next-flash", supportedActions: ["generateContent"] }; })());
      createGeminiClient.mockResolvedValue({ models: { generateContent, list } });
      generateContent.mockImplementation(async ({ model }: { model: string }) => {
        if (model !== "next-flash") throw status(404);
        return { text: "{}" };
      });
      const gen = await createGeminiTextGenerator("k");
      await gen.generate({ system: "s", prompt: "p" });
      const calls = generateContent.mock.calls.length;
      await gen.generate({ system: "s", prompt: "p" });
      expect(generateContent.mock.calls.length).toBe(calls + 1);
      expect(list).toHaveBeenCalledTimes(1);
    } finally {
      delete process.env["MURAQIB_AI_CACHE_DIR"];
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  test("a rate limit is re-thrown as the original error so retry logic still sees status 429", async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "muraqib-exp-"));
    process.env["MURAQIB_AI_CACHE_DIR"] = cacheDir;
    try {
      generateContent.mockRejectedValue(status(429));
      const gen = await createGeminiTextGenerator("k");
      await expect(gen.generate({ system: "s", prompt: "p" })).rejects.toMatchObject({ status: 429 });
    } finally {
      delete process.env["MURAQIB_AI_CACHE_DIR"];
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });
});

describe("isRateLimitError", () => {
  test.each([
    [null, false],
    ["429", false],
    [42, false],
    [{ status: 429 }, true],
    [{ status: 500 }, false],
    [{ message: "got HTTP 429 back" }, true],
    [{ message: "RESOURCE_exhausted: quota" }, true],
    [{ message: "error 4290" }, false],
    [{}, false],
    [{ status: 500, message: undefined }, false],
  ])("%j -> %s", (input, expected) => {
    expect(isRateLimitError(input)).toBe(expected);
  });
});
