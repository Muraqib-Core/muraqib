/**
 * @file src/ai/model-discovery.ts
 * @description Asks Google which Gemini models the user's own key can really use (`models.list`), picks one and
 * remembers the choice for a while. Used by `withModelFallback` when every built-in name answered 404, and by
 * `muraqib ai doctor`. The API key is only handed to the Gemini client; it is never written to the cache or to any message.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createGeminiClient } from "./gemini-client.js";

/** Environment variable that moves the discovery cache to another folder. */
export const AI_CACHE_DIR_ENV = "MURAQIB_AI_CACHE_DIR" as const;
/** How long a discovered model is trusted: 24 hours. */
export const DISCOVERY_TTL_MS = 24 * 60 * 60 * 1000;
/** Upper bound of models read from the list, so a huge answer cannot hang the run. */
const MAX_LISTED = 300;
/** How many ranked models are tried after discovery. */
export const DISCOVERED_TRIES = 3;

/** One entry of the live model list, reduced to what selection needs. */
export interface ListedModel {
  /** Name without the leading `models/`. */
  name: string;
  /** Methods the model supports, for example `generateContent`. */
  actions: readonly string[];
}

/** Returns the models visible to a key. Injectable so tests never touch the network. */
export type ModelLister = (apiKey: string) => Promise<ListedModel[]>;

/** Non-text models that can list `generateContent` but are useless for Muraqib's JSON/text prompts. */
const UNSUITABLE = /embed|imagen|veo|tts|audio|live|image|aqa|robotics|computer-use|learnlm|gemma/i;

function stripPrefix(name: string): string {
  return name.replace(/^models\//, "");
}

/** Keeps models that support `generateContent` and are text models, ranked best first. Pure. */
export function rankModels(models: readonly ListedModel[]): string[] {
  const usable = models.filter((m) => m.actions.includes("generateContent") && !UNSUITABLE.test(m.name) && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(m.name));
  const score = (name: string): number => {
    const flash = name.includes("flash");
    const latest = name.endsWith("-latest");
    const unstable = /preview|exp/.test(name);
    return (flash ? 0 : 4) + (latest ? 0 : 2) + (unstable ? 1 : 0);
  };
  return usable
    .map((m, index) => ({ name: m.name, index, rank: score(m.name) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((m) => m.name)
    .filter((name, i, all) => all.indexOf(name) === i);
}

/** The best model of the list, or undefined when none supports `generateContent`. */
export function pickModel(models: readonly ListedModel[]): string | undefined {
  return rankModels(models)[0];
}

/** Lists models with the real client (`models.list`). Rejects with the SDK error (kept for the caller to classify). */
export const listModelsWithClient: ModelLister = async (apiKey) => {
  const client = await createGeminiClient(apiKey);
  const pager = await client.models.list({ config: { pageSize: 100 } });
  const out: ListedModel[] = [];
  for await (const model of pager) {
    if (typeof model.name !== "string") continue;
    out.push({ name: stripPrefix(model.name), actions: model.supportedActions ?? [] });
    if (out.length >= MAX_LISTED) break;
  }
  return out;
};

/** Folder of the discovery cache: `$MURAQIB_AI_CACHE_DIR`, else `$XDG_CACHE_HOME/muraqib`, else `~/.cache/muraqib`. */
export function discoveryCacheDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env[AI_CACHE_DIR_ENV];
  if (override !== undefined && override !== "") return override;
  const xdg = env.XDG_CACHE_HOME;
  return join(xdg !== undefined && xdg !== "" ? xdg : join(homedir(), ".cache"), "muraqib");
}

const CACHE_FILE = "ai-model.json";

/** What is stored: model names and a time. Never a key, never a key-derived value. */
interface CacheFile {
  version: 1;
  at: number;
  models: string[];
}

/** The cached model names while fresh, else an empty list. Never throws. */
export function readDiscoveryCache(env: NodeJS.ProcessEnv = process.env, now: number = Date.now()): string[] {
  try {
    const data: unknown = JSON.parse(readFileSync(join(discoveryCacheDir(env), CACHE_FILE), "utf8"));
    if (typeof data !== "object" || data === null) return [];
    const { version, at, models } = data as Partial<CacheFile>;
    if (version !== 1 || typeof at !== "number" || !Array.isArray(models) || now - at > DISCOVERY_TTL_MS || at > now + 60_000) return [];
    return models.filter((m): m is string => typeof m === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(m));
  } catch {
    return [];
  }
}

/** Stores the ranked names (best first). Never throws: a read-only disk just means no cache. */
export function writeDiscoveryCache(models: readonly string[], env: NodeJS.ProcessEnv = process.env, now: number = Date.now()): void {
  try {
    const dir = discoveryCacheDir(env);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, CACHE_FILE);
    const tmp = `${file}.${process.pid}.tmp`;
    const body: CacheFile = { version: 1, at: now, models: [...models] };
    writeFileSync(tmp, JSON.stringify(body), "utf8");
    renameSync(tmp, file);
  } catch {
    /* cache is an optimisation only */
  }
}

/** Forgets the cached choice (used when the cached model itself answers 404). Never throws. */
export function clearDiscoveryCache(env: NodeJS.ProcessEnv = process.env): void {
  writeDiscoveryCache([], env, 0);
}

/**
 * Asks the service which models the key can use, caches the best few and returns them (best first).
 * Any failure (no network, bad key, empty list) returns an empty list; the caller reports the original 404.
 */
export async function discoverModels(apiKey: string, env: NodeJS.ProcessEnv = process.env, lister: ModelLister = listModelsWithClient): Promise<string[]> {
  try {
    const ranked = rankModels(await lister(apiKey)).slice(0, DISCOVERED_TRIES);
    if (ranked.length > 0) writeDiscoveryCache(ranked, env);
    return ranked;
  } catch {
    return [];
  }
}
