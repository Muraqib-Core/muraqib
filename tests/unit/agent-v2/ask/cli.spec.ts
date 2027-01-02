import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { runAskCli, type AskIo } from "../../../../src/agent-v2/ask/cli.js";
import { runAgentCli } from "../../../../src/agent-v2/cli.js";
import { hashTree, tmp } from "../fix/helpers.js";
import { FIX_FIRST, gitProject, scripted } from "./project.js";

const KEY = ["AIza", "SyTESTKEY0123456789abcdefghij"].join("");

function io(overrides: Partial<AskIo> = {}): Partial<AskIo> & { text: () => string } {
  let text = "";
  const add = (chunk: string): void => void (text += chunk);
  return { out: add, err: add, env: { GEMINI_API_KEY: KEY }, confirm: undefined, createModel: async () => scripted(FIX_FIRST, "All fixed!"), ...overrides, text: () => text };
}

describe("muraqib-agent ask", () => {
  test("needs the user's key and sends nothing without it", async () => {
    const createModel = vi.fn();
    const fake = io({ env: {}, createModel });
    expect(await runAskCli(["fix it"], fake)).toBe(2);
    expect(fake.text()).toContain("your own Gemini key");
    expect(createModel).not.toHaveBeenCalled();
  });

  test.each([[[]], [["a", "b"]], [["a", "--yes"]], [["a", "--max-turns", "11"]], [["a", "--project", "/no/such/dir"]]])("usage error: %j", async (args) => {
    expect(await runAskCli(args, io())).toBe(2);
  });

  test("help, a flag without its value, and a model that cannot be created", async () => {
    const help = io();
    expect(await runAskCli(["--help"], help)).toBe(0);
    expect(help.text()).toContain("Usage: muraqib-agent ask");
    expect(await runAskCli(["a", "--trace"], io())).toBe(2);
    const broken = io({ createModel: async () => Promise.reject(new Error("package not installed")) });
    expect(await runAskCli(["a"], broken)).toBe(1);
    expect(broken.text()).toContain("package not installed");
  });

  test("a failed model request and the turn limit are said plainly and exit 1", async () => {
    const root = gitProject();
    const trace = (): string => join(tmp("ask-cli-"), "t.jsonl");
    const failing = io({ createModel: async () => ({ next: async () => Promise.reject(new Error("boom")) }) });
    expect(await runAskCli(["a", "--project", root, "--trace", trace()], failing)).toBe(1);
    expect(failing.text()).toContain("The model request failed");
    const endless = io();
    expect(await runAskCli(["a", "--project", root, "--max-turns", "1", "--trace", trace()], endless)).toBe(1);
    expect(endless.text()).toContain("Stopped at the limit");
    expect(endless.text()).toContain("Nothing was fixed");
  }, 120_000);

  test("with no terminal nothing is written, whatever the model claims", async () => {
    const root = gitProject();
    const before = hashTree(root);
    const fake = io();
    const trace = join(tmp("ask-cli-"), "t.jsonl");
    expect(await runAskCli(["fix it", "--project", root, "--trace", trace], fake)).toBe(0);
    expect(hashTree(root)).toBe(before);
    expect(fake.text()).toContain("What the model said (commentary, not checked):");
    expect(fake.text()).toContain("NOT FIXED");
    expect(fake.text()).not.toMatch(/^\s+VERIFIED/m);
    expect(readFileSync(trace, "utf-8")).toContain('"asked":false');
    expect(fake.text() + readFileSync(trace, "utf-8")).not.toContain(KEY);
  }, 120_000);

  test("an approved fix is reported from the checks", async () => {
    const root = gitProject({ typescript: true, test: "node -e 0" });
    const confirm = vi.fn(async () => true);
    const fake = io({ confirm });
    await runAskCli(["fix it", "--project", root, "--trace", join(tmp("ask-cli-"), "t.jsonl")], fake);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(fake.text()).toMatch(/^\s+VERIFIED/m);
    expect(fake.text()).toContain("branch agent/fix-");
  }, 120_000);

  test("is reachable from muraqib-agent", async () => {
    const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    expect(await runAgentCli(["ask", "--help"])).toBe(0);
    expect(write.mock.calls.join()).toContain("Gemini");
    write.mockRestore();
  });
});
