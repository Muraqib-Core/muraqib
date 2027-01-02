import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from "vitest";
import type { AgentPlan, PlanStep } from "../../../../src/agent-v2/types.js";
import type { TextGenerator } from "../../../../src/agent-v2/explain/gemini.js";
import type { ExplainCache } from "../../../../src/agent-v2/explain/cache.js";
import { CACHE_DIR_ENV } from "../../../../src/agent-v2/explain/config.js";
import { generateDemoFixture, removeProject } from "../support.js";

const hoisted = vi.hoisted(() => ({
  events: [] as string[],
  generateContent: vi.fn(),
  secretFound: { value: false },
}));

// The explainer builds its Gemini generator here; the real gemini-client (and its notice state) stays untouched.
vi.mock("../../../../src/agent-v2/explain/gemini.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../src/agent-v2/explain/gemini.js")>();
  return {
    ...actual,
    createGeminiTextGenerator: (): Promise<TextGenerator> =>
      Promise.resolve({
        generate: (request): Promise<string> => hoisted.generateContent(request) as Promise<string>,
      }),
  };
});

vi.mock("../../../../src/agent-v2/explain/redact.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../src/agent-v2/explain/redact.js")>();
  return { ...actual, containsSecret: (text: string): boolean => hoisted.secretFound.value || actual.containsSecret(text) };
});

const FAKE_KEY = "FAKE-DUMMY-KEY-000";

const step = (n: number): PlanStep => ({
  rank: n,
  issueId: `id-${n}`,
  module: "async-guard",
  code: "ASYNC_FLOATING_PROMISE",
  severity: "warning",
  title: `Finding ${n}`,
  fixClass: "floating-promise",
  autoFixable: true,
  file: `src/f${n}.ts`,
  line: n,
  reasons: ["r"],
});

const makePlan = (count: number): AgentPlan => ({
  schemaVersion: "1.0",
  projectRoot: "/tmp/x",
  verdict: "fail",
  ok: true,
  summary: {
    total: count,
    autoFixable: count,
    manual: 0,
    byFixClass: { "floating-promise": count, "deprecated-buffer": 0, "async-effect": 0, "hardcoded-secret": 0, "env-documentation": 0, "env-gitignore": 0, "config-engines": 0, "tsconfig-flag": 0, manual: 0 },
  },
  steps: Array.from({ length: count }, (_, i) => step(i + 1)),
});

const reply = (count: number): string =>
  JSON.stringify({ explanations: Array.from({ length: count }, (_, i) => ({ id: `id-${i + 1}`, text: `Explained id-${i + 1}` })) });

let cacheDir: string;
let saved: Record<string, string | undefined>;
let warn: MockInstance<(message?: unknown) => void>;

beforeEach(() => {
  vi.resetModules();
  hoisted.events.length = 0;
  hoisted.secretFound.value = false;
  hoisted.generateContent.mockReset();
  hoisted.generateContent.mockImplementation(() => {
    hoisted.events.push("request");
    return Promise.resolve(reply(3));
  });
  saved = { g: process.env.GEMINI_API_KEY, k: process.env.GOOGLE_API_KEY, c: process.env[CACHE_DIR_ENV] };
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  cacheDir = mkdtempSync(join(tmpdir(), "agent-v2-notice-"));
  process.env[CACHE_DIR_ENV] = cacheDir;
  warn = vi.spyOn(console, "warn").mockImplementation((message?: unknown) => {
    hoisted.events.push(`warn:${String(message)}`);
  });
});

afterEach(async () => {
  (await import("../../../../src/shared/logger.js")).setSilentMode(false);
  vi.restoreAllMocks();
  const restore = (name: string, v: string | undefined): void => {
    if (v === undefined) delete process.env[name];
    else process.env[name] = v;
  };
  restore("GEMINI_API_KEY", saved.g);
  restore("GOOGLE_API_KEY", saved.k);
  restore(CACHE_DIR_ENV, saved.c);
  rmSync(cacheDir, { recursive: true, force: true });
});

const noticeLines = (): string[] => hoisted.events.filter((e) => e.startsWith("warn:") && e.includes("AI explain"));

async function load(): Promise<{
  explainPlan: typeof import("../../../../src/agent-v2/explain/explainer.js").explainPlan;
  cache: ExplainCache;
  generator: TextGenerator;
  generate: ReturnType<typeof vi.fn>;
}> {
  const { explainPlan } = await import("../../../../src/agent-v2/explain/explainer.js");
  const { ExplainCache: Cache } = await import("../../../../src/agent-v2/explain/cache.js");
  const generate = vi.fn((): Promise<string> => {
    hoisted.events.push("request");
    return Promise.resolve(reply(3));
  });
  return { explainPlan, cache: new Cache(cacheDir), generator: { generate }, generate };
}

describe("explain pre-send notice (explainPlan)", () => {
  test("prints one stderr line, before the request, naming only what is sent", async () => {
    const { explainPlan, cache, generator } = await load();
    const out = await explainPlan(makePlan(3), {}, { generator, apiKey: FAKE_KEY, cache, sleep: () => Promise.resolve() });
    expect(out.explainer?.mode).toBe("llm");
    expect(noticeLines()).toHaveLength(1);
    const firstWarn = hoisted.events.findIndex((e) => e.startsWith("warn:"));
    expect(firstWarn).toBe(0);
    expect(hoisted.events.indexOf("request")).toBeGreaterThan(firstWarn);
    const line = noticeLines()[0] ?? "";
    for (const sent of ["finding id", "severity", "fix class", "file path", "line", "title", "redacted detail"]) expect(line).toContain(sent);
    for (const notSent of ["dependenc", "variable", "version"]) expect(line).not.toContain(notSent);
    expect(line).toContain("no file contents or code snippets");
    expect(line).not.toContain("\n");
  });

  test("a retry does not print the notice again", async () => {
    const { explainPlan, cache } = await load();
    let attempt = 0;
    const generate = vi.fn((): Promise<string> => {
      hoisted.events.push("request");
      attempt += 1;
      return attempt === 1 ? Promise.reject(Object.assign(new Error("quota"), { status: 429 })) : Promise.resolve(reply(1));
    });
    await explainPlan(makePlan(1), {}, { generator: { generate }, apiKey: FAKE_KEY, cache, sleep: () => Promise.resolve() });
    expect(generate).toHaveBeenCalledTimes(2);
    expect(noticeLines()).toHaveLength(1);
  });

  test("not printed when there is no key", async () => {
    const { explainPlan, cache } = await load();
    const out = await explainPlan(makePlan(2), {}, { cache });
    expect(out.explainer?.calls).toBe(0);
    expect(hoisted.generateContent).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  test("not printed when there are no findings", async () => {
    const { explainPlan, cache, generator, generate } = await load();
    await explainPlan(makePlan(0), {}, { generator, apiKey: FAKE_KEY, cache });
    expect(generate).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  test("not printed when every step is served from the cache", async () => {
    const { explainPlan, cache, generator, generate } = await load();
    await explainPlan(makePlan(2), {}, { generator, apiKey: FAKE_KEY, cache, sleep: () => Promise.resolve() });
    expect(noticeLines()).toHaveLength(1);
    warn.mockClear();
    vi.resetModules();
    const again = await load();
    generate.mockClear();
    const out = await again.explainPlan(makePlan(2), {}, { generator: again.generator, apiKey: FAKE_KEY, cache: again.cache });
    expect(out.explainer?.mode).toBe("cached");
    expect(again.generate).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  test("not printed when the secret gate aborts the send", async () => {
    hoisted.secretFound.value = true;
    const { explainPlan, cache, generator, generate } = await load();
    const out = await explainPlan(makePlan(2), {}, { generator, apiKey: FAKE_KEY, cache });
    expect(out.explainer?.notice).toMatch(/nothing was sent/);
    expect(generate).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  test("not printed when the call budget is 0 (no request can be made)", async () => {
    const { explainPlan, cache, generator, generate } = await load();
    await explainPlan(makePlan(2), { maxCalls: 0 }, { generator, apiKey: FAKE_KEY, cache });
    expect(generate).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  test("honours silent mode", async () => {
    const { explainPlan, cache, generator } = await load();
    (await import("../../../../src/shared/logger.js")).setSilentMode(true);
    await explainPlan(makePlan(1), {}, { generator, apiKey: FAKE_KEY, cache, sleep: () => Promise.resolve() });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("one notice per wording when both AI features run in one process", () => {
  test("advisory and explain each print their own line once, never repeated", async () => {
    const { noticeBeforeAiSend } = await import("../../../../src/ai/gemini-client.js");
    const { explainPlan, cache, generator } = await load();
    noticeBeforeAiSend();
    await explainPlan(makePlan(1), {}, { generator, apiKey: FAKE_KEY, cache, sleep: () => Promise.resolve() });
    noticeBeforeAiSend();
    await explainPlan(makePlan(1), { top: 1 }, { generator, apiKey: FAKE_KEY, cache: new (await import("../../../../src/agent-v2/explain/cache.js")).ExplainCache(join(cacheDir, "b")), sleep: () => Promise.resolve() });
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines).toHaveLength(2);
    expect(lines.filter((l) => l.includes("AI advisory:"))).toHaveLength(1);
    expect(lines.filter((l) => l.includes("AI explain:"))).toHaveLength(1);
  });

  test("the advisory wording is unchanged", async () => {
    const { noticeBeforeAiSend } = await import("../../../../src/ai/gemini-client.js");
    noticeBeforeAiSend();
    expect(String(warn.mock.calls[0]?.[0])).toBe(
      "[muraqib] AI advisory: sending redacted finding text, dependency names with plain version ranges and env variable names (no values) to Gemini."
    );
  });
});

describe("muraqib-agent plan --explain (CLI)", () => {
  let project: string;
  let out: string[];

  beforeEach(() => {
    project = generateDemoFixture();
    out = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      out.push(String(chunk));
      return true;
    });
  });
  afterEach(() => removeProject(project));

  test("with a key: notice once on stderr before the request, stdout and exit code as without the notice", async () => {
    process.env.GEMINI_API_KEY = FAKE_KEY;
    const { runAgentCli } = await import("../../../../src/agent-v2/cli.js");
    const code = await runAgentCli(["plan", "--project", project, "--explain"]);
    expect(code).toBe(0);
    expect(hoisted.generateContent).toHaveBeenCalledTimes(1);
    expect(noticeLines()).toHaveLength(1);
    expect(hoisted.events.indexOf("request")).toBeGreaterThan(hoisted.events.findIndex((e) => e.startsWith("warn:")));
    expect(out.join("")).not.toContain("AI explain");
    expect(out.join("")).toContain("Explanations:");
  });

  test("--json keeps stdout valid JSON and the notice stays off stdout", async () => {
    process.env.GEMINI_API_KEY = FAKE_KEY;
    const { runAgentCli } = await import("../../../../src/agent-v2/cli.js");
    const code = await runAgentCli(["plan", "--project", project, "--explain", "--json"]);
    expect(code).toBe(0);
    expect(() => JSON.parse(out.join("")) as unknown).not.toThrow();
    expect(noticeLines()).toHaveLength(1);
  });

  test("without --explain nothing is sent and no notice is printed", async () => {
    process.env.GEMINI_API_KEY = FAKE_KEY;
    const { runAgentCli } = await import("../../../../src/agent-v2/cli.js");
    expect(await runAgentCli(["plan", "--project", project])).toBe(0);
    expect(hoisted.generateContent).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });
});
