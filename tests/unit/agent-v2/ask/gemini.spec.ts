import type { GenerateContentParameters, GenerateContentResponse } from "@google/genai";
import { describe, expect, test } from "vitest";
import { createGeminiChat } from "../../../../src/agent-v2/ask/gemini.js";
import { TOOL_SPECS } from "../../../../src/agent-v2/ask/tools.js";

const reply = (parts: unknown[]): GenerateContentResponse => ({ candidates: [{ content: { role: "model", parts } }] }) as unknown as GenerateContentResponse;

describe("the Gemini adapter (against a fake request function, not the real service)", () => {
  test("declares the three tools, reads calls and sends the model's content and errors back", async () => {
    const requests: GenerateContentParameters[] = [];
    const first = [{ functionCall: { id: "x1", name: "audit", args: {} }, thoughtSignature: "sig" }];
    const chat = await createGeminiChat("k", TOOL_SPECS, async (request) => {
      requests.push({ ...request, contents: structuredClone(request.contents) });
      return reply(requests.length === 1 ? first : [{ text: "ok" }]);
    });
    const turn = await chat.next([{ role: "user", text: "hi" }]);
    expect(turn.calls).toEqual([{ id: "x1", name: "audit", args: {} }]);
    await chat.next([{ role: "user", text: "hi" }, { role: "model", turn }, { role: "tool", results: [{ id: "x1", name: "audit", isError: true, content: { error: "no" } }] }]);
    const contents = requests[1]?.contents as { role: string; parts: unknown[] }[];
    expect(contents[1]?.parts).toEqual(first);
    expect(contents[2]?.parts).toEqual([{ functionResponse: { id: "x1", name: "audit", response: { error: "no", is_error: true } } }]);
    const declared = (requests[0]?.config?.tools?.[0] as { functionDeclarations: { name: string }[] }).functionDeclarations;
    expect(declared.map((d) => d.name)).toEqual(["audit", "propose_fix", "apply_fix"]);
  });

  test("an empty answer is an error, not an empty success", async () => {
    const chat = await createGeminiChat("k", TOOL_SPECS, async () => reply([]));
    await expect(chat.next([{ role: "user", text: "hi" }])).rejects.toThrow("no content");
  });

  test("a blocked reply says why", async () => {
    const chat = await createGeminiChat("k", TOOL_SPECS, async () => ({ promptFeedback: { blockReason: "SAFETY" } }) as unknown as GenerateContentResponse);
    await expect(chat.next([{ role: "user", text: "hi" }])).rejects.toThrow("SAFETY");
  });

  test("a rate limit is retried once, then reported", async () => {
    let asked = 0;
    const limited = async (): Promise<GenerateContentResponse> => {
      asked += 1;
      throw Object.assign(new Error("quota"), { status: 429 });
    };
    const chat = await createGeminiChat("k", TOOL_SPECS, limited, 0);
    await expect(chat.next([{ role: "user", text: "hi" }])).rejects.toThrow("quota");
    expect(asked).toBeGreaterThanOrEqual(2);
  });
});
