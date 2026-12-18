import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { STRICT_REASON, TSC_COMMAND, TsconfigFlagFixer, enableFlag } from "../../../../../src/agent-v2/fix/fixers/tsconfig-flag.js";
import { formatFixReport } from "../../../../../src/agent-v2/fix/report.js";
import { DEFAULT_FIXERS } from "../../../../../src/agent-v2/fix/registry.js";
import { runFixSession } from "../../../../../src/agent-v2/fix/session.js";
import { createPlan } from "../../../../../src/agent-v2/planner.js";
import { issue, put } from "../helpers.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

const TSCONFIG = '{\n  "compilerOptions": {\n    "target": "es2020",\n    "module": "commonjs",\n    "types": [],\n    "skipLibCheck": true,\n    "strict": false,\n    "noImplicitAny": false\n  },\n  "include": ["src"]\n}\n';
const PACKAGE = '{\n  "name": "api",\n  "version": "1.0.0",\n  "description": "d",\n  "license": "MIT",\n  "engines": { "node": ">=18" },\n  "scripts": { "test": "echo ok" }\n}\n';
const CLEAN_SRC = "export const a: number = 1;\nexport function add(x: number, y: number): number {\n  return x + y;\n}\n";
const LOOSE_SRC = "export function one(x) {\n  return x;\n}\nexport function two(y) {\n  return y;\n}\nexport function three(z) {\n  return z;\n}\n";

/** A project that has this repository's TypeScript compiler linked in, as a real project has after `npm install`. */
function project(tsconfig: string, src: string): string {
  const root = mkdtempSync(join(tmpdir(), "agent-v2-tsflag-"));
  roots.push(root);
  put(root, "package.json", PACKAGE);
  put(root, ".gitignore", "node_modules\n");
  put(root, "tsconfig.json", tsconfig);
  put(root, "src/a.ts", src);
  symlinkSync(resolve("node_modules"), join(root, "node_modules"), "dir");
  return root;
}

const flagIssue = (flag: string): ReturnType<typeof issue> =>
  issue(`t-${flag}`, "msg", { module: "config-guard", code: "CONFIG_UNSAFE_SETTING", file: "tsconfig.json", title: `Configuration Issue: tsconfig.json › ${flag}`, tags: ["config", flag, "unsafe_setting"] });

describe("enableFlag", () => {
  test("flips only the value, keeping comments, order and indentation", () => {
    const source = '{\n  // "noImplicitAny": false in a comment\n  "compilerOptions": {\n    /* "noImplicitAny": false */\n    "strict": false, // keep\n    "noImplicitAny":false,\n    "target": "es2020"\n  }\n}\n';
    const edit = enableFlag(source, "noImplicitAny");
    expect(edit).toEqual({ ok: true, content: source.replace('"noImplicitAny":false', '"noImplicitAny":true') });
  });

  test("keeps CRLF and a missing final newline", () => {
    const crlf = TSCONFIG.replace(/\n/g, "\r\n").trimEnd();
    const edit = enableFlag(crlf, "noImplicitAny");
    if (!edit.ok) throw new Error(edit.reason);
    expect(edit.content).toBe(crlf.replace('"noImplicitAny": false', '"noImplicitAny": true'));
    expect(edit.content.endsWith("}")).toBe(true);
  });

  test("never touches strict, and refuses what is not a single literal false", () => {
    expect(enableFlag(TSCONFIG, "noImplicitAny")).toMatchObject({ ok: true });
    expect(enableFlag('{"compilerOptions":{"target":"es5"}}', "noImplicitAny")).toEqual({ ok: false, reason: expect.stringContaining("extended config") });
    expect(enableFlag('{"a":{"noImplicitAny":false},"b":{"noImplicitAny":false}}', "noImplicitAny")).toEqual({ ok: false, reason: expect.stringContaining("2 times") });
    expect(enableFlag('{"noImplicitAny": true}', "noImplicitAny")).toEqual({ ok: false, reason: expect.stringContaining("not literally false") });
    expect(enableFlag('{"x": "noImplicitAny", "noImplicitAnyish": false}', "noImplicitAny")).toMatchObject({ ok: false });
  });
});

describe("TsconfigFlagFixer", () => {
  const fixer = new TsconfigFlagFixer();

  test("handles noImplicitAny and strict of tsconfig.json only", () => {
    expect(fixer.handles(flagIssue("noImplicitAny"))).toBe(true);
    expect(fixer.handles(flagIssue("strict"))).toBe(true);
    expect(fixer.handles(flagIssue("noUnusedLocals"))).toBe(false);
    expect(fixer.handles({ ...flagIssue("noImplicitAny"), file: "package.json" })).toBe(false);
    expect(fixer.handles({ ...flagIssue("noImplicitAny"), code: "CONFIG_MISSING_CONFIG" })).toBe(false);
  });

  test("strict is always manual with a reason; the file is never edited", async () => {
    const root = project(TSCONFIG, CLEAN_SRC);
    expect(fixer.screen(flagIssue("strict"), root)).toBe(STRICT_REASON);
    const plan = await createPlan({ projectRoot: root });
    const strict = plan.steps.find((s) => s.title.endsWith("› strict"));
    expect(strict).toMatchObject({ fixClass: "manual", autoFixable: false });
    expect(strict?.reasons.join(" ")).toContain('never changes "strict"');
  });

  test("without a compiler the flag stays manual and says why", () => {
    const root = mkdtempSync(join(tmpdir(), "agent-v2-tsflag-nocompiler-"));
    roots.push(root);
    put(root, "tsconfig.json", TSCONFIG);
    expect(fixer.screen(flagIssue("noImplicitAny"), root)).toContain("typescript is not installed");
  });

  test("uses node and the compiler entry file, never an npx or .cmd shim", () => {
    expect(TSC_COMMAND).toBe("node node_modules/typescript/bin/tsc --noEmit --pretty false");
  });

  test("accepts the flip when tsc reports no new errors", async () => {
    const root = project(TSCONFIG, CLEAN_SRC);
    const result = await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });
    expect(result.outcomes.filter((o) => o.fix.fixClass === "tsconfig-flag").map((o) => o.status)).toEqual(["applied"]);
    expect(readFileSync(join(root, "tsconfig.json"), "utf-8")).toBe(TSCONFIG.replace('"noImplicitAny": false', '"noImplicitAny": true'));
  });

  test("a CRLF tsconfig is flipped and stays CRLF", async () => {
    const crlf = TSCONFIG.replace(/\n/g, "\r\n");
    const root = project(crlf, CLEAN_SRC);
    await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });
    expect(readFileSync(join(root, "tsconfig.json"), "utf-8")).toBe(crlf.replace('"noImplicitAny": false', '"noImplicitAny": true'));
  });

  test("rejects the flip when it would add errors, writes nothing and prints how many", async () => {
    const root = project(TSCONFIG, LOOSE_SRC);
    const result = await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });
    const outcome = result.outcomes.find((o) => o.fix.fixClass === "tsconfig-flag");
    expect(outcome?.status).toBe("rejected");
    expect(outcome?.note).toContain("enabling noImplicitAny adds 3 errors");
    expect(readFileSync(join(root, "tsconfig.json"), "utf-8")).toBe(TSCONFIG);
    expect(formatFixReport(result)).toContain("left manual: enabling noImplicitAny adds 3 errors");
  });

  test("shows only the errors the flip would add, not the ones the project already has", async () => {
    const root = project(TSCONFIG, `${LOOSE_SRC}export const old: string = 5;\n`);
    const result = await runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS });
    const outcome = result.outcomes.find((o) => o.fix.fixClass === "tsconfig-flag");
    expect(outcome?.note).toContain("adds 3 errors (tsc: 1 error before, 4 errors after)");
    const shown = (outcome?.commandOutput ?? "").split("\n");
    expect(shown).toHaveLength(3);
    expect(shown.every((line) => line.includes("TS7006"))).toBe(true);
    expect(outcome?.fix.warnings.join(" ")).not.toContain("kept only");
  });

  test("a project that already has errors is judged by the difference", async () => {
    const root = project(TSCONFIG, `${CLEAN_SRC}export const bad: string = 5;\n`);
    const result = await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });
    expect(result.outcomes.find((o) => o.fix.fixClass === "tsconfig-flag")?.status).toBe("applied");
  });

  test("a second run changes nothing", async () => {
    const root = project(TSCONFIG, CLEAN_SRC);
    await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });
    const once = readFileSync(join(root, "tsconfig.json"), "utf-8");
    const again = await runFixSession({ projectRoot: root, mode: "apply", fixers: DEFAULT_FIXERS, approve: async () => true });
    expect(again.outcomes.filter((o) => o.fix.fixClass === "tsconfig-flag")).toEqual([]);
    expect(readFileSync(join(root, "tsconfig.json"), "utf-8")).toBe(once);
  });

  test("propose mode (a temp copy without node_modules) still finds the compiler of the real project", async () => {
    const root = project(TSCONFIG, CLEAN_SRC);
    const result = await runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS });
    expect(result.outcomes.find((o) => o.fix.fixClass === "tsconfig-flag")?.status).toBe("verified");
    expect(result.patch).toContain('+    "noImplicitAny": true');
    expect(readFileSync(join(root, "tsconfig.json"), "utf-8")).toBe(TSCONFIG);
  });
});
