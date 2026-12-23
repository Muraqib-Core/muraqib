import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { aiIdleNotice } from "../../../src/agent-v2/ai-fix/cli.js";
import { runAgentCli } from "../../../src/agent-v2/cli.js";
import type { AiRunInfo } from "../../../src/agent-v2/fix/types.js";
import { advisoryText } from "../../../src/cli/advisory.js";
import { formatReport } from "../../../src/cli/formatters.js";
import { runCli } from "../../../src/cli/index.js";
import type { AuditReport } from "../../../src/cli/types.js";

const generateContent = vi.fn();
vi.mock("@google/genai", () => ({
  GoogleGenAI: vi.fn(function () {
    return { models: { generateContent } };
  }),
}));

let dir: string;
let out: string[];
let err: string[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "muraqib-ai-notice-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "p", version: "1.0.0" }));
  out = [];
  err = [];
  const capture = (into: string[]) => (chunk: unknown): boolean => {
    into.push(String(chunk));
    return true;
  };
  vi.spyOn(console, "log").mockImplementation((m: unknown) => { out.push(String(m)); });
  vi.spyOn(console, "warn").mockImplementation((m: unknown) => { err.push(String(m)); });
  vi.spyOn(console, "error").mockImplementation((m: unknown) => { err.push(String(m)); });
  vi.spyOn(process.stdout, "write").mockImplementation(capture(out));
  vi.spyOn(process.stderr, "write").mockImplementation(capture(err));
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  vi.stubEnv("GOOGLE_API_KEY", "");
  vi.stubEnv("MURAQIB_AI_MODEL", "");
  vi.stubEnv("MURAQIB_AGENT_MODEL", "");
  generateContent.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const aiLinesOnStderr = (): string[] => err.filter((line) => /AI (advisory|env review|explain)|--ai-advisory/.test(line));

describe("audit and agent with nothing for the model", () => {
  test.each([
    ["audit", ["audit", "--json"]],
    ["agent", ["agent"]],
  ])("%s prints one notice on stderr and keeps stdout JSON", async (_name, command) => {
    await runCli([...command, "--project", dir, "--ai-advisory", "--no-interactive"]);
    expect(aiLinesOnStderr()).toHaveLength(1);
    expect(aiLinesOnStderr()[0]).toContain("no security findings to advise on");
    expect(() => JSON.parse(out.join(""))).not.toThrow();
    expect(generateContent).not.toHaveBeenCalled();
  });

  test("says what the model reviewed when it flagged no unknown variable", async () => {
    writeFileSync(join(dir, ".env"), "MY_FLAG=on\n");
    generateContent.mockResolvedValue({ text: "[]" });
    await runCli(["audit", "--json", "--project", dir, "--ai-advisory"]);
    expect(err.some((l) => l.includes("reviewed the metadata of 1 unknown env variable(s) and flagged none"))).toBe(true);
  });

  test.each([
    ["an empty answer", "", "empty response"],
    ["an answer that is not a list", "{}", "not in the expected format"],
    ["a list of unusable items", "[1]", "not in the expected format"],
  ])("reports %s from the env review once", async (_name, text, expected) => {
    writeFileSync(join(dir, ".env"), "MY_FLAG=on\n");
    generateContent.mockResolvedValue({ text });
    await runCli(["audit", "--json", "--project", dir, "--ai-advisory"]);
    const problems = aiLinesOnStderr().filter((l) => !l.includes("sending"));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(expected);
  });

  test("reports an empty advisory instead of showing nothing", async () => {
    writeFileSync(join(dir, "Dockerfile"), "FROM node:latest\nENV API_TOKEN=abc\n");
    generateContent.mockResolvedValue({ text: "   " });
    await runCli(["audit", "--json", "--project", dir, "--ai-advisory"]);
    expect(err.some((l) => l.includes("Gemini returned an empty response"))).toBe(true);
  });
});

describe("advice reaches the reader", () => {
  const report = (advisory: string): AuditReport => ({
    timestamp: 0,
    projectRoot: "/p",
    summary: { total: 0, critical: 0, error: 0, warning: 0, info: 0 },
    modules: { "ai-advisory": { advisory } },
  });

  test.each(["text", "md", "html"] as const)("the %s report prints it", (format) => {
    expect(formatReport(report("Rotate the token"), format)).toContain("Rotate the token");
  });

  test("--quiet prints it too", () => {
    expect(formatReport(report("Rotate the token"), "text", { quiet: true })).toContain("Rotate the token");
  });

  test("model text cannot send terminal escapes, inject HTML or leave the Markdown block", () => {
    const hostile = "\u001b]0;title\u0007\u001b[31m<script>x</script>\n```\n@someone";
    expect(advisoryText({ "ai-advisory": { advisory: hostile } })).toBe("<script>x</script>\n```\n@someone");
    expect(formatReport(report(hostile), "html")).not.toContain("<script>x");
    expect(formatReport(report(hostile), "md")).toContain("````text\n");
  });

  test("an empty or missing advisory adds nothing", () => {
    expect(advisoryText({})).toBeUndefined();
    expect(advisoryText({ "ai-advisory": { advisory: "\u001b[0m " } })).toBeUndefined();
    expect(formatReport(report(""), "text")).not.toContain("AI advice");
  });

  test.each(["sarif", "csv"])("%s has no place for it and says so on stderr", async (format) => {
    writeFileSync(join(dir, "Dockerfile"), "FROM node:latest\nENV API_TOKEN=abc\n");
    generateContent.mockResolvedValue({ text: "Rotate the token" });
    await runCli(["audit", "-f", format, "--project", dir, "--ai-advisory"]);
    expect(err.some((l) => l.includes(`the ${format} format cannot hold it`))).toBe(true);
    expect(out.join("")).not.toContain("Rotate the token");
  });
});

describe("--ai-advisory where there is no AI step", () => {
  test.each([
    [["context"]],
    [["tool-schema"]],
    [["hook", "no-such-command"]],
    [["--silent", "--path", "."]],
  ])("muraqib %j says it was ignored", async (command) => {
    const cwd = process.cwd();
    process.chdir(dir);
    try {
      await runCli([...command, "--ai-advisory"]);
    } finally {
      process.chdir(cwd);
      process.exitCode = 0;
    }
    expect(err.filter((l) => l.includes("--ai-advisory was ignored"))).toHaveLength(1);
  }, 120_000);
});

describe("muraqib-agent", () => {
  test("plan --json --explain without a key says so on stderr", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    await runAgentCli(["plan", "--json", "--explain", "--project", dir]);
    expect(aiLinesOnStderr().join("")).toContain("No GEMINI_API_KEY set");
    expect(() => JSON.parse(out.join(""))).not.toThrow();
  });

  test.each([["--explain-top", "3"], ["--lang", "ar"]])("plan %s without --explain says it has no effect", async (flag, value) => {
    await runAgentCli(["plan", flag, value, "--project", dir]);
    expect(aiLinesOnStderr().join("")).toContain("have no effect without --explain");
  });

  test.each([["fix"], ["run"]])("%s --ai-fix with nothing to fix says so on stderr", async (command) => {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "p", version: "1.0.0", scripts: { test: "node -e 0" } }));
    await runAgentCli([command, "--ai-fix", "--dry-run", "--project", dir]);
    expect(err.filter((l) => l.includes("AI fix had nothing to do") || l.includes("AI fix did not run"))).toHaveLength(1);
  }, 120_000);

  test("the idle notice stays quiet when something was sent, printed, reused or failed", () => {
    const base: AiRunInfo = { dryRun: false, sent: false, errorsFound: 0, snippetsSent: 0, patchesProposed: 0, discarded: [], notes: [] };
    expect(aiIdleNotice(undefined)).toContain("stopped before the AI step");
    expect(aiIdleNotice(base)).toContain("nothing to do");
    for (const info of [{ ...base, sent: true }, { ...base, failure: "x" }, { ...base, payload: "x" }, { ...base, snippetsSent: 1 }]) {
      expect(aiIdleNotice(info)).toBeUndefined();
    }
  });
});
