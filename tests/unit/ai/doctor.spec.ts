import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { defaultDoctorDeps, runAiCli, type DoctorDeps } from "../../../src/ai/doctor.js";
import { MissingOptionalDependencyError } from "../../../src/utils/optional-dependency.js";
import { runCli } from "../../../src/cli/index.js";

const FAKE_KEY = "FAKE-KEY-for-tests-0000";
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "muraqib-doc-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function makeDeps(over: Partial<DoctorDeps> = {}): { deps: DoctorDeps; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  const deps: DoctorDeps = {
    env: { GEMINI_API_KEY: FAKE_KEY, MURAQIB_AI_CACHE_DIR: dir },
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    loadSdk: async () => undefined,
    probe: async () => 404,
    lister: async () => [{ name: "gemini-flash-latest", actions: ["generateContent"] }],
    generate: async () => "OK",
    ...over,
  };
  return { deps, out, err };
}

describe("muraqib ai doctor", () => {
  test("all checks pass: exit 0, a PASS line per step, the key never printed", async () => {
    const { deps, out } = makeDeps();
    expect(await runAiCli(["doctor"], deps)).toBe(0);
    const text = out.join("\n");
    expect(text.match(/^PASS /gm)).toHaveLength(5);
    expect(text).toContain("found in GEMINI_API_KEY (value not shown)");
    expect(text).not.toContain(FAKE_KEY);
    expect(text).toContain("generateContent worked with");
  });

  test("no key: FAIL with the exact variable to set, dependent steps SKIP, exit 1", async () => {
    const { deps, out } = makeDeps({ env: { MURAQIB_AI_CACHE_DIR: dir } });
    expect(await runAiCli(["doctor"], deps)).toBe(1);
    const text = out.join("\n");
    expect(text).toMatch(/FAIL\s+API key: not set\. Set GEMINI_API_KEY/);
    expect(text).toMatch(/SKIP\s+Usable models/);
    expect(text).toMatch(/SKIP\s+Test call/);
  });

  test("missing SDK names the package to install", async () => {
    const { deps, out } = makeDeps({ loadSdk: async () => { throw new MissingOptionalDependencyError("@google/genai", "x"); } });
    expect(await runAiCli(["doctor"], deps)).toBe(1);
    expect(out.join("\n")).toContain("npm install @google/genai");
  });

  test("network failure is reported and later steps are skipped", async () => {
    const { deps, out } = makeDeps({ probe: async () => { throw new Error("ENOTFOUND"); } });
    expect(await runAiCli(["doctor"], deps)).toBe(1);
    expect(out.join("\n")).toMatch(/FAIL\s+Network: cannot reach/);
    expect(out.join("\n")).toMatch(/SKIP\s+Test call/);
  });

  test("a rejected key shows the safe description, not the raw error", async () => {
    const { deps, out } = makeDeps({ lister: async () => { throw Object.assign(new Error(`bad ${FAKE_KEY}`), { status: 403 }); } });
    expect(await runAiCli(["doctor"], deps)).toBe(1);
    const text = out.join("\n");
    expect(text).toContain("HTTP 403");
    expect(text).not.toContain(FAKE_KEY);
  });

  test("no model supports generateContent", async () => {
    const { deps, out } = makeDeps({ lister: async () => [{ name: "embed-1", actions: ["embedContent"] }] });
    expect(await runAiCli(["doctor"], deps)).toBe(1);
    expect(out.join("\n")).toContain("none supports generateContent");
  });

  test("a failing test call fails the doctor and a 404 tells which variable to set", async () => {
    const { deps, out } = makeDeps({ generate: async () => { throw Object.assign(new Error("nf"), { status: 404 }); } });
    expect(await runAiCli(["doctor"], deps)).toBe(1);
    expect(out.join("\n")).toMatch(/FAIL\s+Test call:.*MURAQIB_AI_MODEL/);
  });

  test("usage errors exit 2 and --help exits 0", async () => {
    const a = makeDeps();
    expect(await runAiCli([], a.deps)).toBe(2);
    expect(a.err.join("\n")).toContain("missing subcommand");
    expect(await runAiCli(["doctor", "--bogus"], a.deps)).toBe(2);
    expect(await runAiCli(["nope"], a.deps)).toBe(2);
    expect(await runAiCli(["--help"], a.deps)).toBe(0);
    expect(a.out.join("\n")).toContain("muraqib ai doctor");
  });

  test("the CLI routes `ai` and rejects unknown subcommands with exit 2", async () => {
    const errors: string[] = [];
    const spy = (await import("vitest")).vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { errors.push(a.join(" ")); });
    try {
      expect(await runCli(["ai", "frobnicate"])).toBe(2);
    } finally {
      spy.mockRestore();
    }
    expect(errors.join("\n")).toContain("unknown argument");
  });

  describe("with the real client against a local fake server", () => {
    let server: Server;
    let saved: string | undefined;
    beforeEach(async () => {
      server = createServer((req, res) => {
        const url = req.url ?? "";
        res.setHeader("content-type", "application/json");
        if (url.includes(":generateContent")) {
          const ok = url.includes("models/gemini-fake-flash");
          res.statusCode = ok ? 200 : 404;
          res.end(JSON.stringify(ok ? { candidates: [{ content: { parts: [{ text: "OK" }] } }] } : { error: { code: 404, message: "not found", status: "NOT_FOUND" } }));
        } else {
          res.end(JSON.stringify({ models: [{ name: "models/gemini-fake-flash", supportedGenerationMethods: ["generateContent"] }] }));
        }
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

    test("dead built-in names are replaced by the model found in the live list", async () => {
      const { deps, out } = makeDeps({
        env: { GEMINI_API_KEY: FAKE_KEY, MURAQIB_AI_CACHE_DIR: dir, GOOGLE_GEMINI_BASE_URL: process.env.GOOGLE_GEMINI_BASE_URL },
        ...(() => { const d = defaultDoctorDeps(); return { probe: d.probe, lister: d.lister, generate: d.generate, loadSdk: d.loadSdk }; })(),
      });
      expect(await runAiCli(["doctor"], deps)).toBe(0);
      expect(out.join("\n")).toContain("generateContent worked with gemini-fake-flash");
    });
  });
});
