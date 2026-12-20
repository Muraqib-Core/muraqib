/**
 * @file src/ai/doctor.ts
 * @description `muraqib ai doctor`: checks, one step at a time, whether the AI features can work on this machine, and
 * says what to change when they cannot. It never prints the API key.
 *
 * Exit codes: 0 every check passed, 1 a check failed, 2 usage error.
 */
import { createGeminiClient } from "./gemini-client.js";
import { describeGeminiError } from "./gemini-errors.js";
import {
  DISCOVERED_TRIES,
  listModelsWithClient,
  rankModels,
  writeDiscoveryCache,
  type ListedModel,
  type ModelLister,
} from "./model-discovery.js";
import { withModelFallback } from "./model-config.js";
import { MODEL_ENV, ModelNotFoundError, ModelRequestError } from "./model-errors.js";
import { loadOptionalDependency, MissingOptionalDependencyError } from "../utils/optional-dependency.js";

/** Public Gemini API address, used only for the reachability probe (`GOOGLE_GEMINI_BASE_URL` overrides it, as it does for the SDK). */
const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com";
const PROBE_TIMEOUT_MS = 8000;

/** Result of one check. */
export interface DoctorStep {
  name: string;
  status: "PASS" | "FAIL" | "SKIP";
  detail: string;
}

/** Everything the doctor touches from outside; tests replace it. */
export interface DoctorDeps {
  env: NodeJS.ProcessEnv;
  /** Prints one line (stdout). */
  out: (line: string) => void;
  /** Prints one usage-error line (stderr). */
  err: (line: string) => void;
  /** Is `@google/genai` installed? Rejects with {@link MissingOptionalDependencyError} when not. */
  loadSdk: () => Promise<void>;
  /** Returns the HTTP status of the service address, or throws on a network failure. */
  probe: (baseUrl: string) => Promise<number>;
  lister: ModelLister;
  /** One tiny `generateContent` call with the given model; returns the reply text. */
  generate: (apiKey: string, model: string) => Promise<string>;
}

async function realProbe(baseUrl: string): Promise<number> {
  const response = await fetch(baseUrl, { method: "GET", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
  return response.status;
}

async function realGenerate(apiKey: string, model: string): Promise<string> {
  const client = await createGeminiClient(apiKey);
  const response = await client.models.generateContent({
    model,
    contents: "Reply with the single word OK.",
    config: { maxOutputTokens: 16, temperature: 0 },
  });
  return response.text ?? "";
}

/** The real dependencies for a normal run. */
export function defaultDoctorDeps(): DoctorDeps {
  return {
    env: process.env,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    loadSdk: async () => {
      await loadOptionalDependency<typeof import("@google/genai")>("@google/genai", "the Gemini AI features");
    },
    probe: realProbe,
    lister: listModelsWithClient,
    generate: realGenerate,
  };
}

/** Usage text of `muraqib ai`. */
export const AI_USAGE = `USAGE:
  muraqib ai doctor        Check the AI setup: key, @google/genai, network, usable models, one tiny test call

EXIT CODES:
  0  every check passed
  1  a check failed (the line says what to set or install)
  2  usage error`;

function keyEnvName(env: NodeJS.ProcessEnv): string | undefined {
  for (const name of ["GEMINI_API_KEY", "GOOGLE_API_KEY"]) {
    if ((env[name] ?? "").trim() !== "") return name;
  }
  return undefined;
}

function show(deps: DoctorDeps, step: DoctorStep): void {
  deps.out(`${step.status.padEnd(4)}  ${step.name}: ${step.detail}`);
}

type Add = (name: string, status: DoctorStep["status"], detail: string) => void;

function checkKey(env: NodeJS.ProcessEnv, add: Add): { name: string; value: string } | undefined {
  const name = keyEnvName(env);
  if (name === undefined) {
    add("API key", "FAIL", 'not set. Set GEMINI_API_KEY (bash: export GEMINI_API_KEY=<key>; PowerShell: $env:GEMINI_API_KEY = "<key>"). GOOGLE_API_KEY is also read.');
    return undefined;
  }
  add("API key", "PASS", `found in ${name} (value not shown)`);
  return { name, value: (env[name] ?? "").trim() };
}

async function checkSdk(deps: DoctorDeps, add: Add): Promise<boolean> {
  try {
    await deps.loadSdk();
    add("@google/genai", "PASS", "installed");
    return true;
  } catch (error) {
    add("@google/genai", "FAIL", error instanceof MissingOptionalDependencyError ? "not installed. Run: npm install @google/genai" : "could not be loaded. Run: npm install @google/genai");
    return false;
  }
}

async function checkNetwork(deps: DoctorDeps, add: Add): Promise<boolean> {
  const baseUrl = (deps.env.GOOGLE_GEMINI_BASE_URL ?? "").trim() || DEFAULT_BASE_URL;
  try {
    add("Network", "PASS", `${baseUrl} answered (HTTP ${await deps.probe(baseUrl)})`);
    return true;
  } catch {
    add("Network", "FAIL", `cannot reach ${baseUrl}. Check your internet connection, firewall or proxy (HTTPS_PROXY).`);
    return false;
  }
}

async function checkModels(deps: DoctorDeps, key: { name: string; value: string }, add: Add): Promise<string[]> {
  try {
    const listed: ListedModel[] = await deps.lister(key.value);
    const models = rankModels(listed);
    if (models.length === 0) {
      add("Usable models", "FAIL", `the key lists ${listed.length} models but none supports generateContent. Create a Gemini API key in Google AI Studio.`);
    } else {
      writeDiscoveryCache(models.slice(0, DISCOVERED_TRIES), deps.env);
      add("Usable models", "PASS", `${models.length} support generateContent; best: ${models[0] ?? ""} (cached 24 h)`);
    }
    return models;
  } catch (error) {
    add("Usable models", "FAIL", `${describeGeminiError(error)}. Check that ${key.name} is a valid Gemini API key.`);
    return [];
  }
}

async function checkTestCall(deps: DoctorDeps, apiKey: string, add: Add): Promise<void> {
  try {
    const outcome = await withModelFallback((model) => deps.generate(apiKey, model), { env: deps.env, apiKey, lister: deps.lister });
    add("Test call", "PASS", `generateContent worked with ${outcome.model}${outcome.discovered ? " (found by discovery)" : ""}`);
  } catch (error) {
    const cause = error instanceof ModelRequestError ? error.cause : error;
    const hint = error instanceof ModelNotFoundError ? ` Set ${MODEL_ENV} to one of the usable models above.` : "";
    add("Test call", "FAIL", `${describeGeminiError(cause)}.${hint}`);
  }
}

/**
 * Runs the checks in order; a step whose prerequisite failed is shown as SKIP.
 *
 * @returns 0 when every check passed, 1 when one failed
 */
export async function runDoctorChecks(deps: DoctorDeps): Promise<number> {
  const steps: DoctorStep[] = [];
  const add: Add = (name, status, detail) => {
    const step = { name, status, detail };
    steps.push(step);
    show(deps, step);
  };
  const key = checkKey(deps.env, add);
  const sdk = await checkSdk(deps, add);
  const reachable = await checkNetwork(deps, add);
  const ready = key !== undefined && sdk && reachable;

  const models = ready ? await checkModels(deps, key, add) : [];
  if (!ready) add("Usable models", "SKIP", "needs a key, @google/genai and network");
  if (ready && models.length > 0) await checkTestCall(deps, key.value, add);
  else add("Test call", "SKIP", "needs a usable model");

  const failed = steps.filter((s) => s.status === "FAIL").length;
  deps.out(failed === 0 ? "\nAll checks passed: the AI features should work." : `\n${failed} check(s) failed: fix the lines marked FAIL above.`);
  return failed === 0 ? 0 : 1;
}

/**
 * Entry of `muraqib ai ...`.
 *
 * @param args - Arguments after `ai`
 * @returns The process exit code (0 ok, 1 failed check, 2 usage)
 */
export async function runAiCli(args: string[], deps: DoctorDeps = defaultDoctorDeps()): Promise<number> {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    deps.out(AI_USAGE);
    return 0;
  }
  if (args[0] !== "doctor" || args.length > 1) {
    deps.err(`muraqib ai: ${args.length === 0 ? "missing subcommand" : `unknown argument '${args.join(" ")}'`}\n${AI_USAGE}`);
    return 2;
  }
  return runDoctorChecks(deps);
}
