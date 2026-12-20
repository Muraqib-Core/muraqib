import { describe, expect, test } from "vitest";
import {
  FALLBACK_MODELS,
  GEMINI_MODEL,
  isModelNotFound,
  modelCandidates,
  resolveModel,
  withModelFallback,
} from "../../../src/ai/model-config.js";
import { MODEL_ENV, MODEL_ENV_ALIAS, ModelNotFoundError, ModelRequestError } from "../../../src/ai/model-errors.js";

const notFound = (): Error => Object.assign(new Error("models/x is not found"), { status: 404 });

describe("resolveModel / modelCandidates", () => {
  test("MURAQIB_AI_MODEL is the main variable and MURAQIB_AGENT_MODEL still works as an alias", () => {
    expect(MODEL_ENV).toBe("MURAQIB_AI_MODEL");
    expect(MODEL_ENV_ALIAS).toBe("MURAQIB_AGENT_MODEL");
    expect(resolveModel({})).toBe(GEMINI_MODEL);
    expect(resolveModel({ MURAQIB_AGENT_MODEL: " old-name " })).toBe("old-name");
    expect(resolveModel({ MURAQIB_AI_MODEL: "new-name", MURAQIB_AGENT_MODEL: "old-name" })).toBe("new-name");
  });

  test("an invalid main value falls through to the alias, then to the default", () => {
    expect(resolveModel({ MURAQIB_AI_MODEL: "bad name!", MURAQIB_AGENT_MODEL: "ok-name" })).toBe("ok-name");
    expect(resolveModel({ MURAQIB_AI_MODEL: "bad name!" })).toBe(GEMINI_MODEL);
  });

  test("without a choice the default is followed by the fallbacks; a choice stands alone", () => {
    expect(modelCandidates({})).toEqual([GEMINI_MODEL, ...FALLBACK_MODELS]);
    expect(modelCandidates({ MURAQIB_AI_MODEL: "m1" })).toEqual(["m1"]);
    expect(modelCandidates({}, "from-code")).toEqual(["from-code"]);
    expect(modelCandidates({ MURAQIB_AI_MODEL: "m1" }, "from-code")).toEqual(["from-code"]);
    expect(modelCandidates({}, "bad name!")).toEqual([GEMINI_MODEL, ...FALLBACK_MODELS]);
  });

  test("the fallback names are not repeated and do not contain the default", () => {
    expect(new Set(FALLBACK_MODELS).size).toBe(FALLBACK_MODELS.length);
    expect(FALLBACK_MODELS).not.toContain(GEMINI_MODEL);
  });
});

describe("isModelNotFound", () => {
  test("recognises status 404 and the NOT_FOUND text, nothing else", () => {
    expect(isModelNotFound(notFound())).toBe(true);
    expect(isModelNotFound(new Error("got NOT_FOUND"))).toBe(true);
    expect(isModelNotFound(new Error("HTTP 500"))).toBe(false);
    expect(isModelNotFound(null)).toBe(false);
    expect(isModelNotFound("404")).toBe(false);
  });
});

describe("withModelFallback", () => {
  test("returns the first model that answers and reports the ones skipped", async () => {
    const asked: string[] = [];
    const outcome = await withModelFallback(async (model) => {
      asked.push(model);
      if (model === GEMINI_MODEL) throw notFound();
      return `answer from ${model}`;
    }, { env: {} });
    expect(asked).toEqual([GEMINI_MODEL, FALLBACK_MODELS[0]]);
    expect(outcome).toEqual({ value: `answer from ${FALLBACK_MODELS[0]}`, model: FALLBACK_MODELS[0], skipped: [GEMINI_MODEL], discovered: false });
  });

  test("throws ModelNotFoundError naming every model when all answer 404", async () => {
    const err = await withModelFallback(async () => { throw notFound(); }, { env: {} }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ModelNotFoundError);
    expect((err as ModelNotFoundError).tried).toEqual([GEMINI_MODEL, ...FALLBACK_MODELS]);
    expect((err as ModelNotFoundError).message).toContain("MURAQIB_AI_MODEL");
  });

  test("any other failure stops at once and keeps the model and the original error", async () => {
    const original = Object.assign(new Error("quota"), { status: 429 });
    const asked: string[] = [];
    const err = await withModelFallback(async (model) => { asked.push(model); throw original; }, { env: {} }).catch((e: unknown) => e);
    expect(asked).toEqual([GEMINI_MODEL]);
    expect(err).toBeInstanceOf(ModelRequestError);
    expect((err as ModelRequestError).model).toBe(GEMINI_MODEL);
    expect((err as ModelRequestError).cause).toBe(original);
    expect((err as ModelRequestError).message).toBe("quota");
  });

  test("a non-Error failure is kept as text", async () => {
    const err = await withModelFallback(async () => { throw "plain"; }, { env: {} }).catch((e: unknown) => e);
    expect((err as ModelRequestError).message).toBe("plain");
  });

  test("a model the user chose is never replaced after a 404", async () => {
    const asked: string[] = [];
    const err = await withModelFallback(async (model) => { asked.push(model); throw notFound(); }, { env: { MURAQIB_AI_MODEL: "mine" } }).catch((e: unknown) => e);
    expect(asked).toEqual(["mine"]);
    expect((err as ModelNotFoundError).tried).toEqual(["mine"]);
  });

  test("uses process.env when no env is given", async () => {
    const asked: string[] = [];
    await withModelFallback(async (model) => { asked.push(model); return 1; });
    expect(asked).toHaveLength(1);
  });
});
