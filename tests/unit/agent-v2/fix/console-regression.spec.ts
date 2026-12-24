import { chmodSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { checksLine, fullyVerified } from "../../../../src/agent-v2/fix/layers.js";
import { formatFixReport } from "../../../../src/agent-v2/fix/report.js";
import { DEFAULT_FIXERS } from "../../../../src/agent-v2/fix/registry.js";
import { runFixSession, type FixOutcome, type FixSessionOptions } from "../../../../src/agent-v2/fix/session.js";
import { put } from "./helpers.js";

/**
 * The regression the user reported: a fixer adds `console.error` (the `.then` chain gets a logging `.catch`), the
 * project's lint forbids `console`, and the agent used to call the result "verified". These tests run the real fixer, the
 * real audit and the real gates on a temp project whose lint rule forbids `console`, in both setups a project can have.
 */
vi.setConfig({ testTimeout: 180_000 });

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

const SERVER = [
  "import express from 'express';",
  "const app = express();",
  "app.get('/users', (req, res) => {",
  "  fetch('https://example.com/users')",
  "    .then((r) => r.json())",
  "    .then((users) => res.json(users));",
  "});",
  "",
].join("\n");

/** An ESLint-like checker for the rule `no-console`: one problem per `console.` in the given files, in ESLint's summary format. */
const NO_CONSOLE = [
  "const fs = require('fs');",
  "const files = process.argv.slice(2).filter((a) => a !== '--' && !a.startsWith('--'));",
  "let n = 0;",
  "for (const f of files) { try { n += (fs.readFileSync(f, 'utf8').match(/console\\./g) || []).length; } catch { /* a missing file has no problem */ } }",
  "if (n > 0) { console.log('\\n\\u2716 ' + n + ' problems (' + n + ' errors, 0 warnings)'); process.exit(1); }",
  "",
].join("\n");

/** The `lint` script variant: lints every source file of the project. */
const LINT_SCRIPT_CJS = `process.argv.push(...require('fs').readdirSync('src').map((f) => 'src/' + f));\n${NO_CONSOLE}`;

function base(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  put(root, "package.json", JSON.stringify({ name: "api", version: "1.0.0", dependencies: { express: "^4.0.0" } }, null, 2));
  put(root, ".gitignore", "node_modules\n");
  put(root, "src/server.ts", SERVER);
  return root;
}

/** Project with a `lint` script that forbids `console`. */
function withLintScript(): string {
  const root = base("agent-v2-console-script-");
  put(root, "package.json", JSON.stringify({ name: "api", version: "1.0.0", scripts: { lint: "node lint.cjs" }, dependencies: { express: "^4.0.0" } }, null, 2));
  put(root, "lint.cjs", LINT_SCRIPT_CJS);
  return root;
}

/** Project with NO `lint` script, an ESLint config and a local `eslint` binary that forbids `console`. */
function withEslintBinary(): string {
  const root = base("agent-v2-console-bin-");
  put(root, "eslint.config.js", "export default [{ rules: { 'no-console': 'error' } }];\n");
  mkdirSync(join(root, "node_modules", ".bin"), { recursive: true });
  put(root, "node_modules/.bin/eslint", `#!/usr/bin/env node\n${NO_CONSOLE}`);
  chmodSync(join(root, "node_modules", ".bin", "eslint"), 0o755);
  return root;
}

const thenFix = (outcomes: readonly FixOutcome[]): FixOutcome | undefined => outcomes.find((o) => o.fix.fixClass === "floating-promise");
const session = (root: string, extra: Partial<FixSessionOptions> = {}): ReturnType<typeof runFixSession> => runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS, skipTests: true, ...extra });

describe.skipIf(process.platform === "win32")("a fix that adds console.* in a project whose lint forbids it", () => {
  test("WITH a lint script: the fix is rejected, with the lint output", async () => {
    const result = await session(withLintScript());
    const outcome = thenFix(result.outcomes);
    expect(outcome?.status).toBe("rejected");
    expect(outcome?.note).toMatch(/lint got worse: npm run lint passed before the change and fails after it/);
    expect(outcome?.commandOutput).toContain("1 problems");
    expect(result.patch).not.toContain("console");
  });

  test("WITHOUT a lint script (ESLint config + local binary): the fix is rejected, judged on the changed file only", async () => {
    const result = await session(withEslintBinary());
    const outcome = thenFix(result.outcomes);
    expect(outcome?.status).toBe("rejected");
    expect(outcome?.note).toMatch(/lint got worse: eslint on 1 changed file passed before the change and fails after it/);
    expect(outcome?.commandOutput).toContain("1 problems");
    expect(result.patch).not.toContain("console");
  });

  test("the report of a rejected fix never says verified", async () => {
    const text = formatFixReport(await session(withEslintBinary()));
    expect(text).toContain("[rejected] Add .catch()");
    expect(text).not.toMatch(/\[verified\] Add \.catch|\[accepted\] Add \.catch/);
    expect(text).not.toContain("[verified]");
  });

  test("with the lint layer switched off the same fix is kept, and the report says lint was NOT checked", async () => {
    const root = withEslintBinary();
    const result = await session(root, { skipLint: true });
    const outcome = thenFix(result.outcomes);
    expect(outcome?.status).toBe("verified");
    expect(outcome?.checks?.lint).toEqual({ status: "skipped", reason: "skipped with --no-lint-gate" });
    expect(fullyVerified(outcome?.checks)).toBe(false);
    const text = formatFixReport(result);
    expect(text).toContain("[accepted, re-audit only]");
    expect(text).not.toContain("[verified]");
    expect(text).toContain("not checked: lint (skipped with --no-lint-gate)");
  });

  test("a lint that does not forbid console keeps the fix and the checks line says lint ran", async () => {
    const root = withEslintBinary();
    put(root, "node_modules/.bin/eslint", "#!/usr/bin/env node\nprocess.exit(0);\n");
    const outcome = thenFix((await session(root)).outcomes);
    expect(outcome?.status).toBe("verified");
    expect(outcome?.checks?.lint.status).toBe("ok");
    expect(checksLine(outcome?.checks ?? ({} as never))).toMatch(/^checked: audit ok, tsc skipped \(no tsconfig\.json\), lint ok, tests skipped/);
  });
});
