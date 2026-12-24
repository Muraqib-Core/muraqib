import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { EnginesNodeFixer, addEnginesNode, configSettingOf } from "../../../../../src/agent-v2/fix/fixers/engines-node.js";
import { DEFAULT_FIXERS } from "../../../../../src/agent-v2/fix/registry.js";
import { runFixSession } from "../../../../../src/agent-v2/fix/session.js";
import { createPlan } from "../../../../../src/agent-v2/planner.js";
import { issue, put } from "../helpers.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

function project(packageJson: string): string {
  const root = mkdtempSync(join(tmpdir(), "agent-v2-engines-"));
  roots.push(root);
  put(root, "package.json", packageJson);
  put(root, ".gitignore", "node_modules\n");
  put(root, ".nvmrc", "18\n");
  return root;
}

const PLAIN = '{\n  "name": "api",\n  "version": "1.0.0",\n  "scripts": {\n    "test": "vitest"\n  }\n}\n';

describe("addEnginesNode", () => {
  test("appends engines as the last key and keeps every other byte", () => {
    const edit = addEnginesNode(PLAIN, ">=18.0.0");
    expect(edit).toEqual({ ok: true, content: expect.any(String) });
    if (!edit.ok) return;
    expect(edit.content).toBe('{\n  "name": "api",\n  "version": "1.0.0",\n  "scripts": {\n    "test": "vitest"\n  },\n  "engines": {\n    "node": ">=18.0.0"\n  }\n}\n');
    expect(Object.keys(JSON.parse(edit.content) as object)).toEqual(["name", "version", "scripts", "engines"]);
  });

  test("keeps CRLF line endings and the final newline", () => {
    const crlf = PLAIN.replace(/\n/g, "\r\n");
    const edit = addEnginesNode(crlf, ">=18.0.0");
    if (!edit.ok) throw new Error(edit.reason);
    expect(edit.content.replace(/\r\n/g, "")).not.toContain("\n");
    expect(edit.content.endsWith("}\r\n")).toBe(true);
    expect(edit.content).toBe(`${crlf.slice(0, crlf.lastIndexOf("\r\n  }") + 5)},\r\n  "engines": {\r\n    "node": ">=18.0.0"\r\n  }\r\n}\r\n`);
  });

  test("keeps tabs, four spaces, a missing final newline and a BOM", () => {
    const tabs = addEnginesNode('{\n\t"name": "a"\n}', ">=18.0.0");
    if (!tabs.ok) throw new Error(tabs.reason);
    expect(tabs.content).toBe('{\n\t"name": "a",\n\t"engines": {\n\t\t"node": ">=18.0.0"\n\t}\n}');
    const four = addEnginesNode('{\n    "name": "a"\n}\n', ">=18.0.0");
    if (!four.ok) throw new Error(four.reason);
    expect(four.content).toContain('    "engines": {\n        "node"');
    const bom = addEnginesNode(`\uFEFF${PLAIN}`, ">=18.0.0");
    if (!bom.ok) throw new Error(bom.reason);
    expect(bom.content.startsWith("\uFEFF{")).toBe(true);
  });

  test("an empty object has no indentation to copy, so it is left to a person", () => {
    expect(addEnginesNode("{\n  \n}\n", ">=18.0.0")).toEqual({ ok: false, reason: expect.stringContaining("no indentation") });
  });

  test("refuses what it cannot edit safely, with a reason", () => {
    expect(addEnginesNode("{ nope", ">=18.0.0")).toEqual({ ok: false, reason: expect.stringContaining("not valid JSON") });
    expect(addEnginesNode("[1]", ">=18.0.0")).toEqual({ ok: false, reason: expect.stringContaining("not a JSON object") });
    expect(addEnginesNode('{\n  "engines": { "npm": ">=9" }\n}\n', ">=18.0.0")).toEqual({ ok: false, reason: expect.stringContaining('already has an "engines"') });
    expect(addEnginesNode('{"name":"a"}', ">=18.0.0")).toEqual({ ok: false, reason: expect.stringContaining("one line") });
  });
});

describe("EnginesNodeFixer", () => {
  const fixer = new EnginesNodeFixer();
  const engines = (over = {}): ReturnType<typeof issue> => issue("e1", "Node.js version not specified", { module: "config-guard", code: "CONFIG_MISSING_CONFIG", file: "package.json", title: "Configuration Issue: package.json › engines.node", tags: ["config", "engines.node", "missing_config"], ...over });

  test("handles only the engines.node rule of config-guard", () => {
    expect(fixer.handles(engines())).toBe(true);
    expect(fixer.handles(engines({ title: "Configuration Issue: package.json › scripts.test" }))).toBe(false);
    expect(fixer.handles(engines({ code: "CONFIG_UNSAFE_SETTING" }))).toBe(false);
    expect(fixer.handles(engines({ file: "tsconfig.json" }))).toBe(false);
    expect(configSettingOf(engines(), "CONFIG_MISSING_CONFIG")).toBe("engines.node");
  });

  test("screen explains a package.json it cannot edit and is silent for a good one", () => {
    expect(fixer.screen(engines(), project(PLAIN))).toBeUndefined();
    expect(fixer.screen(engines(), project('{"name":"a"}'))).toContain("one line");
    const missing = mkdtempSync(join(tmpdir(), "agent-v2-engines-none-"));
    roots.push(missing);
    expect(fixer.screen(engines(), missing)).toBeUndefined();
  });

  test("real audit: the plan marks it auto-fixable and the session verifies and applies it", async () => {
    const root = project(PLAIN);
    const plan = await createPlan({ projectRoot: root });
    const step = plan.steps.find((s) => s.code === "CONFIG_MISSING_CONFIG" && s.file === "package.json" && s.detail?.includes("Node.js version"));
    expect(step?.fixClass).toBe("config-engines");
    expect(step?.autoFixable).toBe(true);

    const result = await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });
    const kept = result.outcomes.filter((o) => o.fix.fixClass === "config-engines");
    expect(kept.map((o) => o.status)).toEqual(["applied"]);
    expect(JSON.parse(readFileSync(join(root, "package.json"), "utf-8")) as unknown).toMatchObject({ engines: { node: ">=18.0.0" } });
  });

  test("a second run changes nothing", async () => {
    const root = project(PLAIN);
    await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });
    const once = readFileSync(join(root, "package.json"), "utf-8");
    const again = await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });
    expect(again.outcomes.filter((o) => o.fix.fixClass === "config-engines")).toEqual([]);
    expect(readFileSync(join(root, "package.json"), "utf-8")).toBe(once);
  });

  test("real audit with a CRLF package.json keeps CRLF", async () => {
    const root = project(PLAIN.replace(/\n/g, "\r\n"));
    await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });
    const text = readFileSync(join(root, "package.json"), "utf-8");
    expect(text).toContain('"engines"');
    expect(text.replace(/\r\n/g, "")).not.toMatch(/\n/);
  });
});
