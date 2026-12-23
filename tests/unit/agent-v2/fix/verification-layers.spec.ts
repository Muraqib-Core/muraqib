import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { describeLayers } from "../../../../src/agent-v2/fix/capabilities.js";
import { formatFixReport } from "../../../../src/agent-v2/fix/report.js";
import { DEFAULT_FIXERS } from "../../../../src/agent-v2/fix/registry.js";
import { runFixSession, type FixOutcome, type FixSessionOptions } from "../../../../src/agent-v2/fix/session.js";
import { testGatePlan } from "../../../../src/agent-v2/fix/test-gate.js";
import { formatPrDescription } from "../../../../src/agent-v2/pr-description.js";
import { createPlan } from "../../../../src/agent-v2/planner.js";
import { put } from "./helpers.js";

/** Real audit, real fixer (`.then` chain without `.catch`: the fix adds `console.error`), real npm; tools of the project are tiny node scripts. */
vi.setConfig({ testTimeout: 180_000 });

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

const SERVER = "import express from 'express';\nconst app = express();\napp.get('/u', (req, res) => {\n  fetch('https://example.com/u')\n    .then((r) => r.json())\n    .then((u) => res.json(u));\n});\n";

/** A stand-in for `tsc --noEmit --pretty false`: one `error TS` line per `console.` in src. */
const FAKE_TSC = "const fs=require('fs');let n=0;for(const f of fs.readdirSync('src')){const m=fs.readFileSync('src/'+f,'utf8').match(/console\\./g)||[];m.forEach(()=>console.log('src/'+f+'(1,1): error TS2304: console is not allowed'));n+=m.length}process.exit(n>0?1:0)";
/** A test suite that fails when a `.catch(` exists in src. */
const FAKE_TEST = "const fs=require('fs');const bad=fs.readdirSync('src').some((f)=>fs.readFileSync('src/'+f,'utf8').includes('.catch('));if(bad){console.log('1 test failed: a .catch( was found');process.exit(1)}";

interface Setup {
  tsc?: "forbid-console" | "broken";
  lint?: boolean;
  test?: "no-catch" | "stub" | "always-fails";
  existingTscErrors?: boolean;
}

function project(setup: Setup): string {
  const root = mkdtempSync(join(tmpdir(), "agent-v2-layers-"));
  roots.push(root);
  const scripts: Record<string, string> = {};
  if (setup.lint === true) scripts["lint"] = "node -e 0";
  if (setup.test === "no-catch") scripts["test"] = "node check.cjs";
  if (setup.test === "stub") scripts["test"] = 'echo "Error: no test specified" && exit 1';
  if (setup.test === "always-fails") scripts["test"] = "node -e process.exit(1)";
  put(root, "package.json", JSON.stringify({ name: "api", version: "1.0.0", scripts, dependencies: { express: "^4.0.0" } }, null, 2));
  put(root, ".gitignore", "node_modules\n");
  put(root, ".nvmrc", "18\n");
  put(root, "src/server.ts", SERVER);
  if (setup.test === "no-catch") put(root, "check.cjs", FAKE_TEST);
  if (setup.tsc !== undefined) {
    put(root, "tsconfig.json", JSON.stringify({ compilerOptions: { strict: true } }));
    put(root, "node_modules/typescript/bin/tsc", setup.tsc === "broken" ? "process.exit(2)" : FAKE_TSC);
  }
  if (setup.existingTscErrors === true) put(root, "src/old.ts", "console.log(1);\nconsole.log(2);\n");
  return root;
}

const thenFix = (outcomes: readonly FixOutcome[]): FixOutcome | undefined => outcomes.find((o) => o.fix.fixClass === "floating-promise");
const session = (root: string, extra: Partial<FixSessionOptions> = {}): ReturnType<typeof runFixSession> => runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS, ...extra });

describe("the tsc layer judges every fix", () => {
  test("a fix that adds a compiler error is rejected, whatever its class", async () => {
    const outcome = thenFix((await session(project({ tsc: "forbid-console" }), { skipTests: true })).outcomes);
    expect(outcome?.status).toBe("rejected");
    expect(outcome?.note).toBe("tsc: the fix adds 1 error (0 errors before, 1 error after)");
    expect(outcome?.commandOutput).toContain("error TS2304");
  });

  test("errors that were already there are not held against the fix, only the ones it adds", async () => {
    const outcome = thenFix((await session(project({ tsc: "forbid-console", existingTscErrors: true }), { skipTests: true })).outcomes);
    expect(outcome?.status).toBe("rejected");
    expect(outcome?.note).toBe("tsc: the fix adds 1 error (2 errors before, 3 errors after)");
  });

  test("a fix that adds no error is kept and the tsc layer is ok", async () => {
    const result = await session(project({ tsc: "forbid-console" }), { skipTests: true });
    const engines = result.outcomes.find((o) => o.fix.fixClass === "config-engines");
    expect(engines?.status).toBe("verified");
    expect(engines?.checks?.tsc.status).toBe("ok");
  });

  test("without a tsconfig, without TypeScript, with --no-tsc-gate, or with a compiler that cannot run, the layer is skipped with the reason, never a rejection", async () => {
    const none = project({});
    expect(thenFix((await session(none, { skipTests: true })).outcomes)?.checks?.tsc).toEqual({ status: "skipped", reason: "no tsconfig.json" });
    const noTs = project({});
    put(noTs, "tsconfig.json", "{}");
    expect(thenFix((await session(noTs, { skipTests: true })).outcomes)?.checks?.tsc).toEqual({ status: "skipped", reason: "typescript is not installed in node_modules" });
    expect(thenFix((await session(project({ tsc: "forbid-console" }), { skipTests: true, skipTypeCheck: true })).outcomes)?.checks?.tsc).toEqual({ status: "skipped", reason: "skipped with --no-tsc-gate" });
    const broken = thenFix((await session(project({ tsc: "broken" }), { skipTests: true })).outcomes);
    expect(broken?.status).toBe("verified");
    expect(broken?.checks?.tsc.status).toBe("skipped");
    expect(broken?.checks?.tsc.reason).toMatch(/tsc could not be measured/);
  });
});

describe("the test layer runs once on the batch", () => {
  test("passing tests: every layer ran, so the fix is called verified, and the cost is in the report", async () => {
    const result = await session(project({ tsc: "forbid-console", lint: true, test: "no-catch" }));
    const engines = result.outcomes.find((o) => o.fix.fixClass === "config-engines");
    expect(engines?.checks).toMatchObject({ audit: { status: "ok" }, tsc: { status: "ok" }, lint: { status: "ok" }, tests: { status: "ok" } });
    expect(result.testGate).toMatchObject({ state: "ok", command: "npm test", runs: 2 });
    const text = formatFixReport(result);
    expect(text).toContain("[verified] Add \"engines\"");
    expect(text).toContain("checked: audit ok, tsc ok, lint ok, tests ok");
    expect(text).toContain("tests: npm test passed before and after the kept fixes (2 runs");
  });

  test("tests that fail after the kept fixes reject the whole batch and withhold the patch", async () => {
    // tsc and lint do not object to the .catch; only the test suite does.
    const root = project({ lint: true, test: "no-catch" });
    const result = await session(root);
    expect(result.testGate?.state).toBe("failed");
    expect(result.testGate?.batchRejected).toBe(true);
    expect(result.patch).toBe("");
    expect(result.outcomes.length).toBeGreaterThan(0);
    for (const o of result.outcomes) {
      expect(o.status).toBe("rejected");
      expect(o.note).toMatch(/npm test fails with the kept fixes applied and passed without them/);
      expect(o.checks?.tests.status).toBe("failed");
    }
    expect(result.issuesAfter).toBe(result.issuesBefore);
    const text = formatFixReport(result);
    expect(text).toContain("tests: FAILED");
    expect(text).toContain("No patch is written");
    expect(text).not.toContain("[verified]");
    expect(readFileSync(join(root, "src/server.ts"), "utf-8")).toBe(SERVER);
  });

  test("tests that already fail cannot judge anything: skipped, with the reason, fixes kept as accepted", async () => {
    const result = await session(project({ test: "always-fails" }));
    expect(result.testGate?.state).toBe("skipped");
    expect(result.testGate?.reason).toMatch(/already fail before the fixes/);
    const kept = result.outcomes.filter((o) => o.status === "verified");
    expect(kept.length).toBeGreaterThan(0);
    for (const o of kept) expect(o.checks?.tests.status).toBe("skipped");
    expect(formatFixReport(result)).toContain("[accepted, re-audit only]");
  });

  test("no test script (or npm's placeholder): tests are skipped with the reason and no process is started", async () => {
    for (const test of [undefined, "stub" as const]) {
      const result = await session(project(test === undefined ? {} : { test }));
      expect(result.testGate).toEqual({ state: "skipped", reason: "no test script in package.json", runs: 0, durationMs: 0 });
      const text = formatFixReport(result);
      expect(text).toContain("tests skipped (no test script in package.json)");
      expect(text).toContain("not checked: tests (no test script in package.json)");
    }
  });

  test("--no-test-gate skips them and says so; nothing is run", async () => {
    const result = await session(project({ test: "always-fails" }), { skipTests: true });
    expect(result.testGate).toMatchObject({ state: "skipped", reason: "skipped with --no-test-gate", runs: 0 });
  });

  test("--verify-cmd is the test layer: run per fix, not repeated on the batch", async () => {
    const result = await session(project({ test: "always-fails" }), { verifyCommands: ["node -e 0"] });
    expect(result.testGate?.reason).toMatch(/covered by --verify-cmd \(node -e 0\)/);
    const kept = result.outcomes.find((o) => o.status === "verified");
    expect(kept?.checks?.tests).toEqual({ status: "ok", reason: "--verify-cmd: node -e 0" });
  });

  test("apply mode cannot undo what it wrote: the fixes stay applied, the failure is loud", async () => {
    const root = project({ test: "no-catch" });
    const result = await session(root, { mode: "apply", approve: async () => true });
    expect(result.testGate?.state).toBe("failed");
    expect(result.testGate?.batchRejected).toBeUndefined();
    expect(result.outcomes.some((o) => o.status === "applied")).toBe(true);
    const text = formatFixReport(result);
    expect(text).toContain("WARNING: the fixes are already on the branch");
    expect(text).toContain("tests: FAILED");
  });

  test("nothing kept means nothing tested", async () => {
    const root = project({ test: "no-catch" });
    const result = await session(root, { maxFixes: 0 });
    expect(result.testGate).toMatchObject({ state: "skipped", runs: 0 });
  });
});

describe("the PR text reflects the layers that really ran", () => {
  test("all layers ran: it says so; one skipped: it says NOT checked and why", async () => {
    const full = project({ tsc: "forbid-console", lint: true, test: "no-catch" });
    const fullResult = await session(full);
    const plan = await createPlan({ projectRoot: full });
    const body = formatPrDescription(plan, fullResult).body;
    expect(body).toContain("- tsc: checked, ok for");
    expect(body).toContain("- tests: checked, ok for");
    expect(body).toContain("tests: npm test passed before and after the kept fixes");
    expect(body).not.toContain("NOT checked");

    const partial = project({ lint: true });
    const partialResult = await session(partial);
    const partialBody = formatPrDescription(await createPlan({ projectRoot: partial }), partialResult).body;
    expect(partialBody).toContain("- tsc: NOT checked (no tsconfig.json)");
    expect(partialBody).toContain("- tests: NOT checked (no test script in package.json)");
    expect(partialBody).toContain("- lint: checked, ok for");
    expect(partialBody).toContain("A layer marked NOT checked above did not run");
  });
});

describe("what a project can be checked by (plan --json, additive)", () => {
  test("describeLayers names how each layer would run, or why it cannot", () => {
    const bare = project({});
    expect(describeLayers(bare)).toEqual({
      audit: { available: true, via: "muraqib audit on a temporary copy" },
      tsc: { available: false, reason: "no tsconfig.json" },
      lint: { available: false, reason: "no lint script and no ESLint/Biome config" },
      tests: { available: false, reason: "no test script in package.json" },
    });
    expect(describeLayers(project({ tsc: "forbid-console", lint: true, test: "no-catch" }))).toMatchObject({ tsc: { available: true, via: "tsc --noEmit" }, lint: { available: true, via: "npm run lint" }, tests: { available: true, via: "npm test" } });
  });

  test("testGatePlan gives --verify-cmd precedence over --no-test-gate", () => {
    const root = project({ test: "no-catch" });
    expect(testGatePlan(root, [], false)).toEqual({ command: "npm test" });
    expect(testGatePlan(root, [], true)).toEqual({ reason: "skipped with --no-test-gate" });
    expect(testGatePlan(root, ["x"], true).reason).toMatch(/covered by --verify-cmd/);
  });
});
