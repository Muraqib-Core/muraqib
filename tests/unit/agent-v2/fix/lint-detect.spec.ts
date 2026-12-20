import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { LintGate, detectLinters } from "../../../../src/agent-v2/fix/lint-gate.js";
import type { ProposedFix } from "../../../../src/agent-v2/fix/types.js";
import { put } from "./helpers.js";

vi.setConfig({ testTimeout: 120_000 });

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

function project(): string {
  const root = mkdtempSync(join(tmpdir(), "agent-v2-detect-"));
  roots.push(root);
  put(root, "package.json", JSON.stringify({ name: "p", version: "1.0.0" }));
  return root;
}

function binary(root: string, name: string, body: string): void {
  put(root, `node_modules/.bin/${name}`, `#!/usr/bin/env node\n${body}\n`);
  chmodSync(join(root, "node_modules", ".bin", name), 0o755);
}

const fixOf = (...files: string[]): ProposedFix => ({ id: "x|y", fixClass: "floating-promise", title: "t", resolves: [], edits: files.map((file) => ({ file, content: "a\n" })), warnings: [], removesSecret: false });
const gate = (root: string, tools: ("eslint" | "biome")[], reason = "none"): LintGate => new LintGate({ script: undefined, tools, noLinterReason: reason, timeoutMs: 60_000, projectRoot: root });

describe("detectLinters", () => {
  test("no script and no config: says so", () => {
    expect(detectLinters(project())).toEqual({ tools: [], reason: "no lint script and no ESLint/Biome config" });
  });

  test("a config without the binary is reported, never downloaded", () => {
    const root = project();
    put(root, "eslint.config.mjs", "export default [];\n");
    expect(detectLinters(root)).toEqual({ tools: [], reason: "eslint config found but the linter is not installed in node_modules" });
  });

  test("config + local binary: eslint (flat or legacy config, or an eslintConfig key) and biome", () => {
    for (const config of ["eslint.config.js", ".eslintrc.json", ".eslintrc"]) {
      const root = project();
      put(root, config, "{}\n");
      binary(root, "eslint", "");
      expect(detectLinters(root).tools, config).toEqual(["eslint"]);
    }
    const keyed = project();
    put(keyed, "package.json", JSON.stringify({ name: "p", eslintConfig: { rules: {} } }));
    binary(keyed, "eslint", "");
    expect(detectLinters(keyed).tools).toEqual(["eslint"]);
    const both = project();
    put(both, "biome.json", "{}\n");
    put(both, "eslint.config.js", "export default [];\n");
    binary(both, "biome", "");
    binary(both, "eslint", "");
    expect(detectLinters(both).tools).toEqual(["eslint", "biome"]);
  });

  test("only the tool that has its binary is used", () => {
    const root = project();
    put(root, "biome.json", "{}\n");
    put(root, "eslint.config.js", "export default [];\n");
    binary(root, "biome", "");
    expect(detectLinters(root).tools).toEqual(["biome"]);
  });
});

describe.skipIf(process.platform === "win32")("LintGate without a lint script", () => {
  test("a fix that changes no lintable file does not run the linter and says why", async () => {
    const root = project();
    const verdict = await gate(root, ["eslint"]).check(root, fixOf("package.json", ".gitignore"));
    expect(verdict).toEqual({ ok: true, ran: false, reason: "the fix changes no file the linter reads" });
  });

  test("with no linter the reason of the detection is passed on", async () => {
    const root = project();
    expect(await gate(root, [], "no lint script and no ESLint/Biome config").check(root, fixOf("src/a.ts"))).toEqual({ ok: true, ran: false, reason: "no lint script and no ESLint/Biome config" });
  });

  test("the linter sees only the changed files, and a new file (nothing to lint before) counts from zero", async () => {
    const root = project();
    put(root, "src/old.ts", "console.log(1);\nconsole.log(2);\n");
    // Reports one problem per "console." in the files it is given.
    binary(root, "eslint", "const fs=require('fs');let n=0;for(const f of process.argv.slice(2).filter((a)=>!a.startsWith('--'))){try{n+=(fs.readFileSync(f,'utf8').match(/console\\./g)||[]).length}catch{}}if(n>0){console.log('\\n\\u2716 '+n+' problems ('+n+' errors, 0 warnings)');process.exit(1)}");
    const g = gate(root, ["eslint"]);
    const clean = await g.check(root, { ...fixOf("src/new.ts"), edits: [{ file: "src/new.ts", content: "export const a = 1;\n" }] });
    expect(clean).toMatchObject({ ok: true, ran: true });
    expect(clean.ok && clean.ran ? clean.label : "").toBe("eslint on 1 changed file (not worse)");
    const dirty = await g.check(root, { ...fixOf("src/new.ts"), edits: [{ file: "src/new.ts", content: "console.log(1);\n" }] });
    expect(dirty).toMatchObject({ ok: false });
    expect(!dirty.ok && dirty.reason).toMatch(/lint got worse: eslint on 1 changed file passed before the change and fails after it/);
    // The two console lines of old.ts are not in the changed file list, so they are not held against the fix.
    const same = await g.check(root, { ...fixOf("src/old.ts"), edits: [{ file: "src/old.ts", content: "console.log(1);\nconsole.log(2);\n" }] });
    expect(same).toMatchObject({ ok: true, ran: true });
  });

  test("a changed file whose name could break the shell command is not linted", async () => {
    const root = project();
    binary(root, "eslint", "process.exit(1)");
    expect(await gate(root, ["eslint"]).check(root, fixOf("src/a$(x).ts"))).toMatchObject({ ok: true, ran: false });
  });

  test("a linter that fails before and after without a countable summary is not held against the fix, and says it could not compare", async () => {
    const root = project();
    put(root, "src/a.ts", "x\n");
    binary(root, "eslint", "console.log('Oops! Something went wrong');process.exit(2)");
    const verdict = await gate(root, ["eslint"]).check(root, fixOf("src/a.ts"));
    expect(verdict).toMatchObject({ ok: true, ran: false });
    expect(verdict.ok && !verdict.ran ? verdict.reason : "").toMatch(/lint could not be compared/);
  });

  test("biome runs with its own command and summary line", async () => {
    const root = project();
    put(root, "src/a.ts", "x\n");
    binary(root, "biome", "const f=process.argv.slice(3);console.log(f.length===1&&process.argv[2]==='lint'?'Found 2 errors.':'bad args');process.exit(1)");
    const g = gate(root, ["biome"]);
    const verdict = await g.check(root, { ...fixOf("src/a.ts"), edits: [{ file: "src/a.ts", content: "y\n" }] });
    expect(verdict).toMatchObject({ ok: true, ran: true });
  });
});

