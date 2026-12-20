import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  DISCOVERY_TTL_MS,
  clearDiscoveryCache,
  discoverModels,
  discoveryCacheDir,
  listModelsWithClient,
  pickModel,
  rankModels,
  readDiscoveryCache,
  writeDiscoveryCache,
  type ListedModel,
} from "../../../src/ai/model-discovery.js";
import { GEMINI_MODEL, withModelFallback } from "../../../src/ai/model-config.js";
import { ModelNotFoundError } from "../../../src/ai/model-errors.js";

const gen = ["generateContent"];
const m = (name: string, actions: readonly string[] = gen): ListedModel => ({ name, actions });
const notFound = (): Error => Object.assign(new Error("not found"), { status: 404 });
const FAKE_KEY = "FAKE-KEY-for-tests-0000";

let dir: string;
let env: NodeJS.ProcessEnv;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "muraqib-disc-"));
  env = { MURAQIB_AI_CACHE_DIR: dir };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("rankModels / pickModel", () => {
  test("keeps only generateContent models and prefers flash, then -latest, then stable", () => {
    const ranked = rankModels([
      m("gemini-2.5-pro"),
      m("gemini-3-flash-preview"),
      m("gemini-2.0-flash"),
      m("gemini-flash-latest"),
      m("text-embedding-004", ["embedContent"]),
      m("gemini-embedding-001", gen),
      m("imagen-4", gen),
    ]);
    expect(ranked).toEqual(["gemini-flash-latest", "gemini-2.0-flash", "gemini-3-flash-preview", "gemini-2.5-pro"]);
    expect(pickModel([m("a-model", ["embedContent"])])).toBeUndefined();
    expect(pickModel([])).toBeUndefined();
  });

  test("drops invalid names and duplicates", () => {
    expect(rankModels([m("bad name!"), m("gemini-flash"), m("gemini-flash")])).toEqual(["gemini-flash"]);
  });
});

describe("cache", () => {
  test("round-trips, expires after the TTL and never holds anything but model names and a time", () => {
    writeDiscoveryCache(["gemini-flash-latest"], env, 1000);
    expect(readDiscoveryCache(env, 1000 + 5)).toEqual(["gemini-flash-latest"]);
    expect(readDiscoveryCache(env, 1000 + DISCOVERY_TTL_MS + 1)).toEqual([]);
    const raw = readFileSync(join(dir, "ai-model.json"), "utf8");
    expect(Object.keys(JSON.parse(raw) as object).sort()).toEqual(["at", "models", "version"]);
    clearDiscoveryCache(env);
    expect(readDiscoveryCache(env, 1005)).toEqual([]);
  });

  test("a corrupt or foreign file reads as empty and a missing folder is created", () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "ai-model.json"), "{not json");
    expect(readDiscoveryCache(env)).toEqual([]);
    writeFileSync(join(dir, "ai-model.json"), JSON.stringify({ version: 2, at: Date.now(), models: ["x"] }));
    expect(readDiscoveryCache(env)).toEqual([]);
    const nested = { MURAQIB_AI_CACHE_DIR: join(dir, "a", "b") };
    writeDiscoveryCache(["gemini-flash"], nested);
    expect(readDiscoveryCache(nested)).toEqual(["gemini-flash"]);
  });

  test("cache folder honours the override, then XDG_CACHE_HOME", () => {
    expect(discoveryCacheDir({ MURAQIB_AI_CACHE_DIR: "/x" })).toBe("/x");
    expect(discoveryCacheDir({ XDG_CACHE_HOME: "/y" })).toBe(join("/y", "muraqib"));
  });
});

describe("discoverModels", () => {
  test("ranks, keeps the best three, caches them and never writes the key", async () => {
    const out = await discoverModels(FAKE_KEY, env, async () => [m("a-flash"), m("b-flash"), m("c-flash"), m("d-flash")]);
    expect(out).toEqual(["a-flash", "b-flash", "c-flash"]);
    expect(readDiscoveryCache(env)).toEqual(out);
    expect(readFileSync(join(dir, "ai-model.json"), "utf8")).not.toContain(FAKE_KEY);
  });

  test("a failing list gives an empty answer and writes nothing", async () => {
    expect(await discoverModels(FAKE_KEY, env, async () => { throw new Error("boom"); })).toEqual([]);
    expect(readDiscoveryCache(env)).toEqual([]);
  });
});

describe("withModelFallback discovery", () => {
  test("every built-in name 404s, then the live list is used and the choice is cached", async () => {
    const asked: string[] = [];
    const outcome = await withModelFallback(
      async (model) => {
        asked.push(model);
        if (model !== "gemini-9-flash") throw notFound();
        return "ok";
      },
      { env, apiKey: FAKE_KEY, lister: async () => [m("gemini-9-flash"), m("gemini-9-pro")] }
    );
    expect(outcome).toMatchObject({ value: "ok", model: "gemini-9-flash", discovered: true });
    expect(asked[0]).toBe(GEMINI_MODEL);
    expect(readDiscoveryCache(env)).toEqual(["gemini-9-flash", "gemini-9-pro"]);

    // the next run goes straight to the cached model
    const second: string[] = [];
    await withModelFallback(async (model) => { second.push(model); return "ok"; }, { env, apiKey: FAKE_KEY, lister: async () => { throw new Error("must not be called"); } });
    expect(second).toEqual(["gemini-9-flash"]);
  });

  test("a cached model that now answers 404 is dropped from the cache and the defaults are tried", async () => {
    writeDiscoveryCache(["gone-flash"], env);
    const outcome = await withModelFallback(async (model) => { if (model === "gone-flash") throw notFound(); return model; }, { env, apiKey: FAKE_KEY });
    expect(outcome.model).toBe(GEMINI_MODEL);
    expect(outcome.skipped).toEqual(["gone-flash"]);
    expect(readDiscoveryCache(env)).toEqual([]);
  });

  test("a model named by the user is the only one asked: no list, no cache", async () => {
    writeDiscoveryCache(["cached-flash"], env);
    let listed = false;
    const asked: string[] = [];
    await expect(
      withModelFallback(async (model) => { asked.push(model); throw notFound(); }, {
        env: { ...env, MURAQIB_AI_MODEL: "mine" },
        apiKey: FAKE_KEY,
        lister: async () => { listed = true; return [m("other-flash")]; },
      })
    ).rejects.toBeInstanceOf(ModelNotFoundError);
    expect(asked).toEqual(["mine"]);
    expect(listed).toBe(false);
  });

  test("without a key no discovery happens; with a useless list the 404 is reported and says discovery was tried", async () => {
    await expect(withModelFallback(async () => { throw notFound(); }, { env })).rejects.toMatchObject({ discoveryTried: false });
    const error = await withModelFallback(async () => { throw notFound(); }, { env, apiKey: FAKE_KEY, lister: async () => [] }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ModelNotFoundError);
    expect((error as ModelNotFoundError).discoveryTried).toBe(true);
    expect((error as Error).message).toContain("muraqib ai doctor");
    expect((error as Error).message).not.toContain(FAKE_KEY);
  });

  test("a non-404 failure stops at once and does not trigger discovery", async () => {
    let listed = false;
    await expect(
      withModelFallback(async () => { throw Object.assign(new Error("rate"), { status: 429 }); }, { env, apiKey: FAKE_KEY, lister: async () => { listed = true; return []; } })
    ).rejects.toMatchObject({ name: "ModelRequestError" });
    expect(listed).toBe(false);
  });
});

describe("real client against a local fake server", () => {
  let server: Server;
  let saved: string | undefined;
  const seen: { url: string; key: string | undefined }[] = [];
  beforeEach(async () => {
    seen.length = 0;
    server = createServer((req, res) => {
      const key = req.headers["x-goog-api-key"];
      seen.push({ url: req.url ?? "", key: typeof key === "string" ? key : undefined });
      res.setHeader("content-type", "application/json");
      if ((req.url ?? "").includes(":generateContent")) {
        const live = (req.url ?? "").includes("models/gemini-live-flash");
        res.statusCode = live ? 200 : 404;
        res.end(JSON.stringify(live ? { candidates: [{ content: { parts: [{ text: "OK" }] } }] } : { error: { code: 404, message: "models/x is not found", status: "NOT_FOUND" } }));
        return;
      }
      res.end(JSON.stringify({ models: [
        { name: "models/gemini-live-flash", supportedGenerationMethods: ["generateContent"] },
        { name: "models/text-embedding-9", supportedGenerationMethods: ["embedContent"] },
      ] }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    saved = process.env.GOOGLE_GEMINI_BASE_URL;
    process.env.GOOGLE_GEMINI_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    if (saved === undefined) delete process.env.GOOGLE_GEMINI_BASE_URL;
    else process.env.GOOGLE_GEMINI_BASE_URL = saved;
    await new Promise<void>((r) => server.close(() => r()));
  });

  test("models.list is read through the SDK client and the key travels only as a header", async () => {
    const listed = await listModelsWithClient(FAKE_KEY);
    expect(listed).toEqual([
      { name: "gemini-live-flash", actions: ["generateContent"] },
      { name: "text-embedding-9", actions: ["embedContent"] },
    ]);
    expect(seen[0]?.key).toBe(FAKE_KEY);
    expect(seen[0]?.url).not.toContain(FAKE_KEY);
  });
});
