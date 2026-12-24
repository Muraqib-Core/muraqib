import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { lintCommandFor, lintProblems } from "../../../../src/agent-v2/fix/lint-gate.js";
import { DEFAULT_FIXERS } from "../../../../src/agent-v2/fix/registry.js";
import { runFixSession, type FixOutcome } from "../../../../src/agent-v2/fix/session.js";
import { put } from "./helpers.js";

vi.setConfig({ testTimeout: 120_000 });

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

/** A tiny "linter": reports one problem per `"engines"` line in package.json plus `baseline` fixed ones, in ESLint's summary format. */
const LINTER = (baseline: number): string =>
  `const fs = require("fs");\nconst own = fs.readFileSync("package.json", "utf8").split("\\n").filter((l) => l.includes('"engines"')).length;\nconst n = own + ${baseline};\nif (n > 0) { console.log("\\n✖ " + n + " problems (" + n + " errors, 0 warnings)"); process.exit(1); }\n`;

function project(lint: string | undefined, baseline = 0): string {
  const root = mkdtempSync(join(tmpdir(), "agent-v2-lint-"));
  roots.push(root);
  const scripts = lint === undefined ? "" : `,\n  "scripts": { "lint": "${lint}" }`;
  put(root, "package.json", `{\n  "name": "api",\n  "version": "1.0.0"${scripts}\n}\n`);
  put(root, ".gitignore", "node_modules\n");
  put(root, ".nvmrc", "18\n");
  if (lint !== undefined) put(root, "lint.cjs", LINTER(baseline));
  return root;
}

const enginesOutcome = (outcomes: readonly FixOutcome[]): FixOutcome | undefined => outcomes.find((o) => o.fix.fixClass === "config-engines");
const session = (root: string, skipLint = false) => runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS, skipLint });

describe("lintProblems", () => {
  test("reads ESLint's and Biome's summary lines, 0 for a clean exit and unknown for an unreadable failure", () => {
    expect(lintProblems({ ok: false, output: "a.ts\n  1:1  error  x\n\n✖ 12 problems (10 errors, 2 warnings)" })).toBe(12);
    expect(lintProblems({ ok: false, output: "✖ 1 problem (1 error, 0 warnings)" })).toBe(1);
    expect(lintProblems({ ok: false, output: "Found 3 errors.\nFound 2 warnings." })).toBe(5);
    expect(lintProblems({ ok: true, output: "" })).toBe(0);
    expect(lintProblems({ ok: false, output: "sh: eslint: not found" })).toBeUndefined();
  });
});

describe("lintCommandFor", () => {
  test("npm run lint only when the project has a lint script", () => {
    expect(lintCommandFor(project("node lint.cjs"))).toBe("npm run lint");
    expect(lintCommandFor(project(undefined))).toBeUndefined();
    expect(lintCommandFor(join(tmpdir(), "agent-v2-no-such-project"))).toBeUndefined();
  });
});

describe("the lint gate in a fix session (real npm, real audit)", () => {
  test("a fix that makes lint worse is rejected and says so", async () => {
    const root = project("node lint.cjs");
    const outcome = enginesOutcome((await session(root)).outcomes);
    expect(outcome?.status).toBe("rejected");
    expect(outcome?.note).toMatch(/lint got worse: npm run lint passed before the change and fails after it/);
    expect(outcome?.commandOutput).toContain("1 problems");
  });

  test("--no-lint-gate (skipLint) keeps the same fix", async () => {
    const root = project("node lint.cjs");
    expect(enginesOutcome((await session(root, true)).outcomes)?.status).toBe("verified");
  });

  test("a project whose lint does not care keeps the fix and the report lists lint as not worse", async () => {
    const root = project("node -e 0");
    const outcome = enginesOutcome((await session(root)).outcomes);
    expect(outcome?.status).toBe("verified");
    expect(outcome?.commandCheck?.passed).toContain("npm run lint (not worse)");
  });

  test("a lint that already fails: a change that adds a problem is rejected with both counts", async () => {
    const root = project("node lint.cjs", 2);
    const outcome = enginesOutcome((await session(root)).outcomes);
    expect(outcome?.status).toBe("rejected");
    expect(outcome?.note).toMatch(/reports 3 problems after the change, 2 before/);
  });

  test("a lint that already fails is not blamed for problems the fix did not add", async () => {
    const root = project("node lint.cjs");
    put(root, "lint.cjs", 'console.log("\\n✖ 2 problems (2 errors, 0 warnings)");\nprocess.exit(1);\n');
    const outcome = enginesOutcome((await session(root)).outcomes);
    expect(outcome?.status).toBe("verified");
    expect(outcome?.commandCheck?.passed).toContain("npm run lint (not worse)");
  });

  test("a lint that fails both times without a countable summary is not rejected and the report says it could not compare", async () => {
    const root = project("node lint.cjs");
    put(root, "lint.cjs", 'console.log("eslint: not found");\nprocess.exit(127);\n');
    const outcome = enginesOutcome((await session(root)).outcomes);
    expect(outcome?.status).toBe("verified");
    expect(outcome?.commandCheck?.warnings.join(" ")).toMatch(/lint could not be compared/);
  });

  test("a project without a lint script is unaffected", async () => {
    const root = project(undefined);
    const outcome = enginesOutcome((await session(root)).outcomes);
    expect(outcome?.status).toBe("verified");
    expect(outcome?.commandCheck).toBeUndefined();
    expect(readFileSync(join(root, "package.json"), "utf-8")).not.toContain("engines");
  });
});
