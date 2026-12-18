import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { performConfigAudit } from "../../../src/core/config-guard.js";
import { applyRules, enginesSuggestion, PACKAGE_RULES } from "../../../src/core/config-settings.js";
import type { ConfigIssue } from "../../../src/core/config-types.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

function project(pkg: Record<string, unknown>): string {
  const root = mkdtempSync(join(tmpdir(), "config-engines-"));
  roots.push(root);
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "x", version: "1.0.0", description: "d", license: "MIT", scripts: { test: "vitest" }, ...pkg }));
  return root;
}

const suggestionOf = (root: string): string | undefined => performConfigAudit(root).issues.find((i) => i.setting === "engines.node")?.suggestion;

describe("the engines.node suggestion of the config audit", () => {
  it("uses the range derived from the dependencies and names its source", () => {
    const text = suggestionOf(project({ devDependencies: { vite: "^7.1.0" } }));
    expect(text).toContain('"node": "^20.19.0 || >=22.12.0"');
    expect(text).toContain("derived from vite ^7.1.0");
    expect(text).not.toContain("NOT derived");
  });

  it("says plainly that the range is a default when nothing was derived", () => {
    const text = suggestionOf(project({ dependencies: { express: "^4.19.0" } }));
    expect(text).toContain('"node": ">=18.0.0"');
    expect(text).toContain("NOT derived from your dependencies");
    expect(text).toContain("no dependency of the project sets a Node.js minimum");
  });

  it("is not reported at all when engines.node is set", () => {
    expect(suggestionOf(project({ engines: { node: ">=20" } }))).toBeUndefined();
  });

  it("applyRules keeps the fixed text when no project root is given", () => {
    const issues: ConfigIssue[] = [];
    applyRules(PACKAGE_RULES, {}, "missing_config", issues, []);
    expect(issues.find((i) => i.setting === "engines.node")?.suggestion).toBe('Add "engines": { "node": ">=18.0.0" } to package.json');
  });

  it("enginesSuggestion on a folder with no package.json is the labelled default", () => {
    const root = mkdtempSync(join(tmpdir(), "config-engines-empty-"));
    roots.push(root);
    expect(enginesSuggestion(root)).toContain("NOT derived");
  });
});
