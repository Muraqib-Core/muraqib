import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { addFlag } from "../../../../../src/agent-v2/fix/fixers/tsconfig-flag.js";
import { DEFAULT_FIXERS } from "../../../../../src/agent-v2/fix/registry.js";
import { runFixSession } from "../../../../../src/agent-v2/fix/session.js";
import { createPlan } from "../../../../../src/agent-v2/planner.js";
import { put } from "../helpers.js";

vi.setConfig({ testTimeout: 180_000 });

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

const STRICT_ONLY = '{\n  "compilerOptions": {\n    "target": "es2020",\n    "module": "commonjs",\n    "types": [],\n    "skipLibCheck": true,\n    "strict": false\n  },\n  "include": ["src"]\n}\n';
const PACKAGE = '{\n  "name": "api",\n  "version": "1.0.0",\n  "description": "d",\n  "license": "MIT",\n  "engines": { "node": ">=18" },\n  "scripts": { "test": "echo ok" }\n}\n';
const CLEAN_SRC = "export const a: number = 1;\n";
const LOOSE_SRC = "export function one(x) {\n  return x;\n}\n";

function project(tsconfig: string, src: string): string {
  const root = mkdtempSync(join(tmpdir(), "agent-v2-addflag-"));
  roots.push(root);
  put(root, "package.json", PACKAGE);
  put(root, ".gitignore", "node_modules\n");
  put(root, "tsconfig.json", tsconfig);
  put(root, "src/a.ts", src);
  symlinkSync(resolve("node_modules"), join(root, "node_modules"), "dir");
  return root;
}

describe("addFlag", () => {
  test("adds the flag as the first member and keeps everything else", () => {
    const edit = addFlag(STRICT_ONLY, "noImplicitAny");
    expect(edit).toEqual({ ok: true, content: STRICT_ONLY.replace('    "target"', '    "noImplicitAny": true,\n    "target"') });
  });

  test("keeps CRLF, tabs and comments", () => {
    const source = '{\r\n\t"compilerOptions": {\r\n\t\t// keep me\r\n\t\t"strict": false\r\n\t}\r\n}\r\n';
    expect(addFlag(source, "noImplicitAny")).toEqual({ ok: true, content: '{\r\n\t"compilerOptions": {\r\n\t\t"noImplicitAny": true,\r\n\t\t// keep me\r\n\t\t"strict": false\r\n\t}\r\n}\r\n' });
  });

  test("refuses when the flag is written, when compilerOptions is empty, on one line, missing or twice", () => {
    expect(addFlag('{\n  "compilerOptions": {\n    "noImplicitAny": false\n  }\n}\n', "noImplicitAny")).toMatchObject({ ok: false });
    expect(addFlag('{\n  "compilerOptions": {\n  }\n}\n', "noImplicitAny")).toMatchObject({ ok: false });
    expect(addFlag('{ "compilerOptions": { "strict": false } }', "noImplicitAny")).toMatchObject({ ok: false });
    expect(addFlag('{ "extends": "./base.json" }\n', "noImplicitAny")).toMatchObject({ ok: false });
    const twice = '{\n  "compilerOptions": {\n    "a": 1\n  },\n  "x": {\n    "compilerOptions": {\n      "b": 2\n    }\n  }\n}\n';
    expect(addFlag(twice, "noImplicitAny")).toMatchObject({ ok: false });
  });
});

describe("strict without noImplicitAny", () => {
  test("the plan offers the one flag and keeps strict itself manual-free of changes", async () => {
    const root = project(STRICT_ONLY, CLEAN_SRC);
    const plan = await createPlan({ projectRoot: root });
    expect(plan.steps.find((s) => s.title.endsWith("› strict"))).toMatchObject({ fixClass: "tsconfig-flag", autoFixable: true });
  });

  test("adds noImplicitAny when tsc reports no new errors, says strict stays off, and never touches strict", async () => {
    const root = project(STRICT_ONLY, CLEAN_SRC);
    const result = await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });
    const flag = result.outcomes.filter((o) => o.fix.fixClass === "tsconfig-flag");
    expect(flag.map((o) => o.status)).toEqual(["applied"]);
    expect(flag[0]?.fix.warnings.join(" ")).toContain('"strict" is NOT enabled');
    const written = readFileSync(join(root, "tsconfig.json"), "utf-8");
    expect(written).toContain('"noImplicitAny": true');
    expect(written).toContain('"strict": false');
    expect(result.issuesAfter).toBe(result.issuesBefore);
  });

  test("a second run changes nothing and strict is then manual", async () => {
    const root = project(STRICT_ONLY, CLEAN_SRC);
    await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });
    const once = readFileSync(join(root, "tsconfig.json"), "utf-8");
    const again = await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });
    expect(again.outcomes.filter((o) => o.fix.fixClass === "tsconfig-flag")).toEqual([]);
    expect(readFileSync(join(root, "tsconfig.json"), "utf-8")).toBe(once);
  });

  test("rejected, with the count, when it would add errors; nothing is written", async () => {
    const root = project(STRICT_ONLY, LOOSE_SRC);
    const result = await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });
    const outcome = result.outcomes.find((o) => o.fix.fixClass === "tsconfig-flag");
    expect(outcome?.status).toBe("rejected");
    expect(outcome?.note).toContain("enabling noImplicitAny adds 1 error");
    expect(readFileSync(join(root, "tsconfig.json"), "utf-8")).toBe(STRICT_ONLY);
  });
});
