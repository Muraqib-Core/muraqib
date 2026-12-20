import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { AuditIssue } from "../../../src/core/types.js";

const generateContent = vi.fn();
vi.mock("@google/genai", () => ({
  GoogleGenAI: vi.fn(function () {
    return { models: { generateContent } };
  }),
}));

import * as advisor from "../../../src/ai/advisor.js";
import * as fallback from "../../../src/ai/fallback.js";
import * as client from "../../../src/ai/gemini-client.js";
import { describeGeminiError } from "../../../src/ai/gemini-errors.js";
import { FALLBACK_MODELS, GEMINI_MODEL } from "../../../src/ai/model-config.js";
import { ModelNotFoundError, ModelRequestError } from "../../../src/ai/model-errors.js";

// Shared module instances; the once-per-process notice tests below load their own copies.
const m = { ...advisor, ...fallback, ...client };

const finding = { code: "SEC", severity: "error", title: "Secret", message: "key in server.js", tags: ["security"] } as unknown as AuditIssue;
const notFound = (): Error => Object.assign(new Error("not found"), { status: 404 });
const ok = (text: string): unknown => ({ text, candidates: [{ content: { parts: [{ text }] } }] });

let warnings: string[];

beforeEach(() => {
  generateContent.mockReset();
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  vi.stubEnv("MURAQIB_AI_MODEL", "");
  vi.stubEnv("MURAQIB_AGENT_MODEL", "");
  warnings = [];
  vi.spyOn(console, "warn").mockImplementation((m: unknown) => { warnings.push(String(m)); });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const failures = (): string[] => warnings.filter((w) => /failed/.test(w));

describe("generateFindingsAdvisory (audit --ai-advisory)", () => {
  test("on a 404 it tries the next model from the shared list and still returns the advice", async () => {
    generateContent.mockRejectedValueOnce(notFound()).mockResolvedValueOnce(ok("advice"));
    expect(await m.generateFindingsAdvisory([finding])).toBe("advice");
    expect(generateContent.mock.calls.map((c) => (c[0] as { model: string }).model)).toEqual([GEMINI_MODEL, FALLBACK_MODELS[0]]);
    expect(failures()).toEqual([]);
  });

  test("when every model answers 404 it warns visibly with the models and what to set", async () => {
    generateContent.mockRejectedValue(notFound());
    expect(await m.generateFindingsAdvisory([finding])).toBeNull();
    const [line] = failures();
    expect(line).toContain("AI advisory failed");
    expect(line).toContain(GEMINI_MODEL);
    expect(line).toContain("unverified guesses");
    expect(line).toContain("MURAQIB_AI_MODEL");
  });

  test("a failure that is not a 404 warns with the model and the safe reason, never the raw message", async () => {
    generateContent.mockRejectedValue(Object.assign(new Error("secret-token-in-message"), { status: 403 }));
    expect(await m.generateFindingsAdvisory([finding])).toBeNull();
    const [line] = failures();
    expect(line).toContain(`model ${GEMINI_MODEL}`);
    expect(line).toContain("HTTP 403");
    expect(line).not.toContain("secret-token-in-message");
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  test("a model chosen with MURAQIB_AGENT_MODEL (the alias) is the only one asked and the warning says 'model'", async () => {
    vi.stubEnv("MURAQIB_AGENT_MODEL", "my-model");
    generateContent.mockRejectedValue(notFound());
    await m.generateFindingsAdvisory([finding]);
    expect(generateContent).toHaveBeenCalledTimes(1);
    expect(failures()[0]).toContain("model my-model answered HTTP 404");
    expect(failures()[0]).not.toContain("unverified");
  });

  test("the notice about what is sent is printed before the request", async () => {
    vi.resetModules();
    const fresh = await import("../../../src/ai/advisor.js");
    generateContent.mockResolvedValue(ok("advice"));
    await fresh.generateFindingsAdvisory([finding]);
    expect(warnings.some((w) => w.includes("AI advisory: sending"))).toBe(true);
  });

  test("a missing @google/genai keeps its own once-per-process message, not the failure warning", async () => {
    vi.resetModules();
    vi.doMock("../../../src/utils/optional-dependency.js", async (importOriginal) => {
      const actual = await importOriginal<typeof import("../../../src/utils/optional-dependency.js")>();
      return {
        ...actual,
        loadOptionalDependency: vi.fn(async (pkg: string, feature: string) => {
          throw new actual.MissingOptionalDependencyError(pkg, feature);
        }),
      };
    });
    try {
      const fresh = await import("../../../src/ai/advisor.js");
      expect(await fresh.generateFindingsAdvisory([finding])).toBeNull();
    } finally {
      vi.doUnmock("../../../src/utils/optional-dependency.js");
    }
    expect(failures()).toEqual([]);
    expect(warnings.some((w) => w.includes("AI advisor disabled"))).toBe(true);
  });
});

describe("generateAdvisory (JSON flow)", () => {
  test("announces what is sent and falls back on 404", async () => {
    vi.resetModules();
    const fresh = await import("../../../src/ai/advisor.js");
    generateContent.mockRejectedValueOnce(notFound()).mockResolvedValueOnce(ok("[]"));
    const result = await fresh.generateAdvisory([finding]);
    expect(result.success).toBe(true);
    expect(warnings.some((w) => w.includes("AI advisory: sending"))).toBe(true);
    expect(generateContent).toHaveBeenCalledTimes(2);
  });

  test("an explicit config.model is used alone", async () => {
    generateContent.mockResolvedValue(ok("[]"));
    await m.generateAdvisory([finding], { model: "m" });
    expect(generateContent).toHaveBeenCalledWith(expect.objectContaining({ model: "m" }));
  });
});

describe("analyzeUnknownVariablesWithAi", () => {
  test("falls back on 404 and warns when every model fails", async () => {
    generateContent.mockRejectedValueOnce(notFound()).mockResolvedValueOnce(ok("[]"));
    expect(await m.analyzeUnknownVariablesWithAi(["MY_FLAG"], { MY_FLAG: "v" })).toEqual([]);
    expect(generateContent).toHaveBeenCalledTimes(2);
    generateContent.mockReset();
    generateContent.mockRejectedValue(notFound());
    await m.analyzeUnknownVariablesWithAi(["MY_FLAG"], { MY_FLAG: "v" });
    expect(failures()[0]).toContain("AI env review failed");
  });
});

describe("warnAdvisoryFailure", () => {
  test("accepts a plain error and a custom label", async () => {
    m.warnAdvisoryFailure(new Error("boom"), "Custom");
    expect(warnings[0]).toContain("Custom failed: Gemini request failed.");
  });

  test("unwraps the two wrapper errors", async () => {
    m.warnAdvisoryFailure(new ModelNotFoundError(["a", "b"]));
    m.warnAdvisoryFailure(new ModelRequestError("m1", Object.assign(new Error("x"), { status: 503 })));
    expect(warnings[0]).toContain("models a, b all answered HTTP 404");
    expect(warnings[1]).toContain("model m1");
    expect(warnings[1]).toContain("HTTP 503");
  });
});

describe("describeGeminiError", () => {
  test("covers invalid key, hints, server errors, network codes and unknown shapes", async () => {
    expect(describeGeminiError("text")).toBe("Gemini request failed");
    expect(describeGeminiError({ status: 400, message: "API key not valid" })).toContain("rejected as invalid");
    expect(describeGeminiError({ status: 401 })).toContain("authentication failed");
    expect(describeGeminiError({ status: 418 })).toContain("unexpected response");
    expect(describeGeminiError({ status: 502 })).toContain("server error");
    expect(describeGeminiError({ cause: { code: "ENOTFOUND" } })).toContain("ENOTFOUND");
    expect(describeGeminiError({ code: "ECONNRESET" })).toContain("ECONNRESET");
    expect(describeGeminiError({ message: "x" })).toBe("Gemini request failed");
  });
});
