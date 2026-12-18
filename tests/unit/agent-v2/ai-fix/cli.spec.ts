import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AI_FIX_USAGE, aiFailed, aiLines, setupAiFix } from "../../../../src/agent-v2/ai-fix/cli.js";
import { testCommandsFor } from "../../../../src/agent-v2/ai-fix/commands.js";
import { FIX_USAGE, runFixCli } from "../../../../src/agent-v2/fix-cli.js";
import { RUN_USAGE, runRunCli, type RunIo } from "../../../../src/agent-v2/run-cli.js";
import { put, tmp } from "../fix/helpers.js";
import { aiProject } from "./project.js";

vi.setConfig({ testTimeout: 180_000 });

let out = "";
let err = "";
const roots: string[] = [];
let saved: string | undefined;

beforeEach(() => {
  out = "";
  err = "";
  saved = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = `AIza${"x".repeat(35)}`;
  vi.spyOn(process.stdout, "write").mockImplementation(((s: string | Uint8Array) => ((out += String(s)), true)) as never);
  vi.spyOn(process.stderr, "write").mockImplementation(((s: string | Uint8Array) => ((err += String(s)), true)) as never);
});
afterEach(() => {
  vi.restoreAllMocks();
  if (saved === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = saved;
  roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true }));
});

function project(): string {
  const root = aiProject();
  roots.push(root);
  return root;
}

describe("usage", () => {
  test("both commands document --ai-fix and what it sends", () => {
    for (const usage of [FIX_USAGE, RUN_USAGE]) {
      expect(usage).toContain("--ai-fix");
      expect(usage).toContain("SENDS lines of your code");
      expect(usage).toContain("Google may use submitted data to improve its products");
    }
    expect(AI_FIX_USAGE).toContain("--dry-run");
  });
});

describe("testCommandsFor", () => {
  test("uses --verify-cmd, else a real test script, never npm's stub", () => {
    const root = tmp("agent-v2-tc-");
    roots.push(root);
    expect(testCommandsFor(root, [])).toBeUndefined();
    put(root, "package.json", JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
    expect(testCommandsFor(root, [])).toBeUndefined();
    put(root, "package.json", JSON.stringify({ scripts: { test: "vitest run" } }));
    expect(testCommandsFor(root, [])).toEqual(["npm test"]);
    expect(testCommandsFor(root, ["make check"])).toEqual(["make check"]);
    put(root, "package.json", "{not json");
    expect(testCommandsFor(root, [])).toBeUndefined();
  });

  test("setupAiFix is blocked without tests, except for a dry run", () => {
    const root = tmp("agent-v2-tc-");
    roots.push(root);
    put(root, "package.json", "{}");
    expect(setupAiFix(root, [], false)).toEqual({ blocked: expect.stringContaining("nothing was sent") });
    expect("hook" in setupAiFix(root, [], true)).toBe(true);
  });
});

describe("fix --ai-fix", () => {
  test("without a test command it stops before anything runs and exits 1", async () => {
    const root = tmp("agent-v2-fixcli-");
    roots.push(root);
    put(root, "package.json", "{}");
    expect(await runFixCli(["--project", root, "--ai-fix"])).toBe(1);
    expect(err).toContain("AI fix did not run");
  });

  test("--ai-fix --dry-run prints exactly what would be sent, sends nothing and exits 0", async () => {
    delete process.env.GEMINI_API_KEY;
    const root = project();
    expect(await runFixCli(["--project", root, "--ai-fix", "--dry-run"])).toBe(0);
    expect(out).toContain("Exactly what would be sent:");
    expect(out).toContain("| > 1| export function add(a, b) {");
    expect(out).toContain("Sent to Gemini: nothing");
    expect(err).not.toContain("sending");
  });

  test("with no key it exits 1 and says nothing was sent: never a silent success", async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    const root = project();
    expect(await runFixCli(["--project", root, "--ai-fix"])).toBe(1);
    expect(out).toContain("FAILED: no Gemini API key");
    expect(err).toContain("AI fix did not do its job");
  });

  test("without --ai-fix there is no AI section at all", async () => {
    const root = project();
    expect(await runFixCli(["--project", root])).toBe(0);
    expect(out).not.toContain("AI fix");
  });
});

describe("run --ai-fix", () => {
  function io(): RunIo & { text: () => string } {
    let text = "";
    return {
      interactive: false,
      ask: async () => "",
      out: (t) => void (text += t),
      err: (t) => void (text += t),
      now: () => new Date("2026-12-15T10:20:30Z"),
      tempDir: () => {
        const dir = tmp("agent-run-ai-");
        roots.push(dir);
        return dir;
      },
      text: () => text,
    };
  }

  test("--dry-run shows the request and exits 0", async () => {
    delete process.env.GEMINI_API_KEY;
    const root = project();
    const fake = io();
    expect(await runRunCli(["--project", root, "--ai-fix", "--dry-run"], fake)).toBe(0);
    expect(fake.text()).toContain("Exactly what would be sent:");
  });

  test("a failed AI step makes the run exit 1 and says so", async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    const root = project();
    const git = (...args: string[]): void => void execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: root, stdio: "ignore" });
    writeFileSync(join(root, ".gitignore"), "node_modules\n");
    git("init", "-q");
    git("add", ".");
    git("commit", "-q", "-m", "init");
    const real = io();
    expect(await runRunCli(["--project", root, "--ai-fix", "--yes"], real)).toBe(1);
    expect(real.text()).toContain("FAILED: no Gemini API key");
    expect(real.text()).toContain("AI fix did not do its job");
  });
});

describe("aiLines / aiFailed", () => {
  test("a failure is loud and a clean step is not a failure", () => {
    const base = { dryRun: false, sent: false, errorsFound: 0, snippetsSent: 0, patchesProposed: 0, discarded: [], notes: [] };
    expect(aiLines(undefined)).toEqual([]);
    expect(aiFailed(undefined)).toBe(false);
    expect(aiFailed(base)).toBe(false);
    expect(aiLines({ ...base, failure: "boom" }).join("\n")).toContain("FAILED: boom");
  });
});
