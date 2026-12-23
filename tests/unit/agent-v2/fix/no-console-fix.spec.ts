import { readFileSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_FIXERS } from "../../../../src/agent-v2/fix/registry.js";
import { runFixSession, type FixSessionOptions, type FixSessionResult } from "../../../../src/agent-v2/fix/session.js";
import { createPlan } from "../../../../src/agent-v2/planner.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../support.js";

vi.setConfig({ testTimeout: 180_000 });

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(removeProject));

const CHAIN = "export function load(): void {\n  fetch('/api/items').then((r) => r.json());\n}\n";
const CALL = "async function save(): Promise<void> {}\nexport function f(): void {\n  save();\n}\n";

/** A project with the repository's real ESLint, linted by its own config with the given `no-console` setting. */
function project(source: string, rule: string): string {
  const root = makeTmpProject("agent-v2-no-console-");
  roots.push(root);
  writeProjectFile(root, "package.json", JSON.stringify({ name: "p", version: "1.0.0" }));
  writeProjectFile(
    root,
    "eslint.config.mjs",
    `import tsParser from "@typescript-eslint/parser";\nexport default [{ files: ["**/*.ts"], languageOptions: { parser: tsParser }, rules: { "no-console": ${rule} } }];\n`,
  );
  writeProjectFile(root, "src/a.ts", source);
  symlinkSync(resolve("node_modules"), join(root, "node_modules"), "junction");
  return root;
}

const session = (root: string, extra: Partial<FixSessionOptions> = {}): Promise<FixSessionResult> =>
  runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS, skipTests: true, skipTypeCheck: true, ...extra });

const issueId = async (root: string): Promise<string> => (await createPlan({ projectRoot: root })).steps.find((s) => s.fixClass === "floating-promise")?.issueId ?? "";

describe("floating-promise fix in a project whose ESLint restricts console", () => {
  test.each(['"error"', '"warn"'])("no-console %s: the chain is left manual with the reason, nothing is proposed", async (rule) => {
    const result = await session(project(CHAIN, rule));
    expect(result.outcomes).toEqual([]);
    expect(result.skipped.map((s) => s.reason).join()).toMatch(/no-console.*by hand/);
  });

  test.each([
    ['["error", { allow: ["warn"] }]', "console.warn(error)"],
    ['["error", { allow: ["warn", "error"] }]', "console.error(error)"],
    ['"off"', "console.error(error)"],
  ])("no-console %s: the handler uses %s and passes lint", async (rule, handler) => {
    const result = await session(project(CHAIN, rule));
    expect(result.outcomes.map((o) => [o.status, o.checks?.lint.status])).toEqual([["verified", "ok"]]);
    expect(result.patch).toContain(`.catch((error: unknown) => { ${handler}; })`);
    expect(result.patch).not.toContain("eslint-disable");
  });

  test("the catch choice is not offered, and choosing it anyway is refused with the reason", async () => {
    const root = project(CALL, '"error"');
    const asked = await session(root);
    expect(asked.decisions[0]?.options.map((o) => o.key)).toEqual(["async", "void"]);
    expect(asked.decisions[0]?.question).toContain("no-console");
    const chosen = await session(root, { choices: new Map([[await issueId(root), "catch"]]) });
    expect(chosen.outcomes).toEqual([]);
    expect(chosen.skipped.map((s) => s.reason).join()).toContain("no-console");
  });

  test("the catch choice writes the allowed method", async () => {
    const root = project(CALL, '["error", { allow: ["warn"] }]');
    const result = await session(root, { choices: new Map([[await issueId(root), "catch"]]) });
    expect(result.patch).toContain("save().catch((error: unknown) => { console.warn(error); });");
    expect(result.outcomes[0]?.status).toBe("verified");
  });

  test("never writes the real project in propose mode", async () => {
    const root = project(CHAIN, '["error", { allow: ["warn"] }]');
    await session(root);
    expect(readFileSync(join(root, "src/a.ts"), "utf-8")).toBe(CHAIN);
  });
});
