import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import { syncBuiltinESMExports } from "module";
import os from "os";
import path from "path";
import { runAuditForAgent } from "../../../src/agent/run-audit-for-agent.js";
import { createAuditReport } from "../../../src/cli/audit-report.js";
import { formatJson, formatText } from "../../../src/cli/formatters.js";
import { collectAuditResults } from "../../../src/orchestrator/collect-results.js";
import { findNotAnalysed, formatNotAnalysedLines } from "../../../src/orchestrator/not-analysed.js";

const MODULES = ["async-guard", "dead-code-guard"];
/** `async-guard` reads plain JavaScript; only its callback-pyramid heuristic is not applied to it. */
const ASYNC_ON_JS = { files: 0, extensions: {}, rulesNotApplied: { ASYNC_CALLBACK_HELL: { files: 2, extensions: { js: 1, mjs: 1 } } } };
const TWELVE = 12;
/** Only catches a runaway scan: shared CI runners (macOS Intel) are several times slower than a developer machine. */
const TIME_BUDGET_MS = 5000;
const MANY_FILES = 2000;
const OVER_ONE_MB = 1_100_000;

describe("not-analysed notice", () => {
  let root: string;
  const write = (relative: string, content = "const x = 1;\n"): void => {
    const full = path.join(root, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "not-analysed-"));
    write("package.json", '{"name":"t","version":"1.0.0"}\n');
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  describe("findNotAnalysed", () => {
    it("a JavaScript-only project: dead-code-guard left the files unread and async-guard skips only its callback heuristic", () => {
      write("src/a.js");
      write("src/b.js");
      write("src/c.mjs");
      write("src/d.cjs");
      expect(findNotAnalysed(root, MODULES)).toEqual({
        "async-guard": { files: 0, extensions: {}, rulesNotApplied: { ASYNC_CALLBACK_HELL: { files: 4, extensions: { cjs: 1, js: 2, mjs: 1 } } } },
        "dead-code-guard": { files: 4, extensions: { cjs: 1, js: 2, mjs: 1 } },
      });
    });

    it("a TypeScript-only project has nothing to report", () => {
      write("src/a.ts");
      write("src/b.tsx");
      write("src/c.mts");
      write("src/d.cts");
      write("src/e.jsx");
      expect(findNotAnalysed(root, MODULES)).toBeUndefined();
    });

    it("a mixed project counts only the files the modules do not read", () => {
      write("src/a.ts");
      write("src/b.js");
      write("src/c.jsx");
      expect(findNotAnalysed(root, MODULES)).toEqual({
        "async-guard": { files: 0, extensions: {}, rulesNotApplied: { ASYNC_CALLBACK_HELL: { files: 1, extensions: { js: 1 } } } },
        "dead-code-guard": { files: 1, extensions: { js: 1 } },
      });
    });

    it("leaves out files listed in .muraqibignore", () => {
      write("src/a.js");
      write("legacy/b.js");
      write("legacy/c.js");
      write(".muraqibignore", "legacy/\n");
      expect(findNotAnalysed(root, ["dead-code-guard"])).toEqual({ "dead-code-guard": { files: 1, extensions: { js: 1 } } });
      write(".muraqibignore", "src/\nlegacy/\n");
      expect(findNotAnalysed(root, ["dead-code-guard"])).toBeUndefined();
    });

    it("leaves out test files, build output, dependencies, .d.ts, .min.js and public assets", () => {
      write("tests/a.js");
      write("test/b.js");
      write("src/__tests__/c.js");
      write("src/d.test.js");
      write("src/e.spec.mjs");
      write("dist/f.js");
      write("node_modules/dep/g.js");
      write("public/h.js");
      write("src/vendor.min.js");
      write("src/types.d.ts");
      expect(findNotAnalysed(root, MODULES)).toBeUndefined();
    });

    it("leaves out a .js file that is the compiled twin of a .ts file", () => {
      write("src/a.ts");
      write("src/a.js");
      write("src/b.mjs");
      expect(findNotAnalysed(root, ["dead-code-guard"])).toEqual({ "dead-code-guard": { files: 1, extensions: { mjs: 1 } } });
    });

    it("reports only the modules that ran and never the ones that read every extension", () => {
      write("src/a.js");
      expect(findNotAnalysed(root, ["secret-guard", "security-patterns-guard", "react-guard"])).toBeUndefined();
      expect(findNotAnalysed(root, ["secret-guard", "dead-code-guard", "dead-code-guard"])).toEqual({
        "dead-code-guard": { files: 1, extensions: { js: 1 } },
      });
      expect(findNotAnalysed(root, [])).toBeUndefined();
    });

    it("does not open any file and stays within the time budget on 2000 files", () => {
      for (let i = 0; i < MANY_FILES; i++) write(`src/d${i % 40}/f${i}.js`, "");
      const spies = [vi.spyOn(fs, "readFileSync"), vi.spyOn(fs, "openSync")];
      syncBuiltinESMExports(); // so that `import { readFileSync } from "node:fs"` is watched too
      try {
        const started = performance.now();
        const found = findNotAnalysed(root, MODULES);
        expect(performance.now() - started).toBeLessThan(TIME_BUDGET_MS);
        expect(found?.["dead-code-guard"]?.files).toBe(MANY_FILES);
        const opened = spies.flatMap((spy) => spy.mock.calls.map(([file]) => String(file)));
        expect(opened.filter((file) => file.endsWith(".js"))).toEqual([]);
      } finally {
        for (const spy of spies) spy.mockRestore();
        syncBuiltinESMExports();
      }
    });
  });

  describe("formatNotAnalysedLines", () => {
    it("groups the modules with the same counts on one line and says `not analysed`", () => {
      const lines = formatNotAnalysedLines({
        "async-guard": { files: TWELVE, extensions: { js: TWELVE } },
        "dead-code-guard": { files: TWELVE, extensions: { js: TWELVE } },
      });
      expect(lines).toEqual(["12 .js file(s) not analysed by async-guard, dead-code-guard"]);
      expect(lines.join("\n")).not.toMatch(/clean/i);
    });

    it("lists each extension and keeps different counts on separate lines", () => {
      expect(
        formatNotAnalysedLines({
          "async-guard": { files: 15, extensions: { js: TWELVE, mjs: 3 } },
          "dead-code-guard": { files: TWELVE, extensions: { js: TWELVE } },
        })
      ).toEqual(["12 .js, 3 .mjs file(s) not analysed by async-guard", "12 .js file(s) not analysed by dead-code-guard"]);
    });

    it("says which rules are not applied to files a module does read, and does not call those files unread", () => {
      const rules = ["ASYNC_CALLBACK_HELL", "ASYNC_FLOATING_PROMISE", "ASYNC_MISSING_AWAIT", "ASYNC_UNHANDLED_PROMISE"];
      const skipped = Object.fromEntries(rules.map((code) => [code, { files: 15, extensions: { js: TWELVE, mjs: 3 } }]));
      const lines = formatNotAnalysedLines({
        "async-guard": { files: 0, extensions: {}, rulesNotApplied: skipped },
        "dead-code-guard": { files: 15, extensions: { js: TWELVE, mjs: 3 } },
      });
      expect(lines).toEqual([
        "12 .js, 3 .mjs file(s) not analysed by dead-code-guard",
        `${rules.join(", ")} not applied to 12 .js, 3 .mjs file(s) by async-guard (its other rules do read them)`,
      ]);
      expect(lines.join("\n")).not.toContain("not analysed by async-guard");
    });

    it("prints nothing without a summary", () => {
      expect(formatNotAnalysedLines(undefined)).toEqual([]);
    });
  });

  describe("reports", () => {
    beforeEach(() => {
      write("src/app.js", "async function save() {}\nfunction run() {\n  save();\n}\nmodule.exports = { run };\n");
      write("src/lib.mjs");
    });

    it("collectAuditResults returns it and leaves results, exit code and counts alone", async () => {
      const collected = await collectAuditResults({ projectRoot: root, modules: MODULES });
      expect(collected.notAnalysed).toEqual({
        "async-guard": ASYNC_ON_JS,
        "dead-code-guard": { files: 2, extensions: { js: 1, mjs: 1 } },
      });
      expect(collected.results.every((result) => result.issues.length === 0 && result.status === "ok")).toBe(true);
    });

    it("the text report says `not analysed` in the summary and keeps the module status", async () => {
      const report = await createAuditReport({ projectRoot: root, format: "text", verbose: false, modules: MODULES, failOnWarning: false });
      const text = formatText(report);
      expect(text).toContain("  1 .js, 1 .mjs file(s) not analysed by dead-code-guard");
      expect(text).toContain("Total Issues:  0");
      expect(report.exitCode).toBe(0);
      expect(report.summary).toEqual({ total: 0, critical: 0, error: 0, warning: 0, info: 0 });
    });

    it("the JSON report carries `notAnalysed` additively", async () => {
      const report = await createAuditReport({ projectRoot: root, format: "json", verbose: false, modules: MODULES, failOnWarning: false });
      expect((JSON.parse(formatJson(report)) as { notAnalysed: unknown }).notAnalysed).toEqual({
        "async-guard": ASYNC_ON_JS,
        "dead-code-guard": { files: 2, extensions: { js: 1, mjs: 1 } },
      });
    });

    it("the agent report is schema 1.3 and carries `notAnalysed` without a new issue", async () => {
      const report = await runAuditForAgent({ projectRoot: root, modules: MODULES });
      expect(report.schemaVersion).toBe("1.3");
      expect(report.notAnalysed).toEqual({
        "async-guard": ASYNC_ON_JS,
        "dead-code-guard": { files: 2, extensions: { js: 1, mjs: 1 } },
      });
      expect(report).toMatchObject({ ok: true, verdict: "pass", exitCode: 0, truncated: 0, summary: { total: 0 } });
    });

    it("sits next to `skipped` without replacing it", async () => {
      write("src/huge.ts", `export const big = "${"x".repeat(OVER_ONE_MB)}";\n`);
      const report = await createAuditReport({ projectRoot: root, format: "json", verbose: false, modules: MODULES, failOnWarning: false });
      expect(report.skipped?.reasons.tooLarge).toBe(1);
      expect(report.notAnalysed).toBeDefined();
      expect(formatText(report)).toMatch(/1 file\(s\) skipped[\s\S]*file\(s\) not analysed by dead-code-guard/);
    });

    it("keeps `ignored` and `notAnalysed` apart: a hidden issue is not an unread file", async () => {
      write("src/hidden.ts", "export function f(): void {\n  fetch('/x');\n}\n");
      write(".muraqibignore", "src/hidden.ts\n");
      const report = await createAuditReport({ projectRoot: root, format: "json", verbose: false, modules: MODULES, failOnWarning: false });
      expect(report.ignored?.files).toBe(1);
      expect(report.summary.error).toBe(0);
      expect(report.notAnalysed?.["dead-code-guard"]?.files).toBe(2);
    });

    it("no field and no line when every file was analysed", async () => {
      fs.rmSync(path.join(root, "src"), { recursive: true });
      write("src/a.ts");
      const report = await createAuditReport({ projectRoot: root, format: "json", verbose: false, modules: ["async-guard"], failOnWarning: false });
      expect("notAnalysed" in report).toBe(false);
      expect(formatText(report)).not.toContain("not analysed");
      expect("notAnalysed" in (await runAuditForAgent({ projectRoot: root, modules: MODULES }))).toBe(false);
    });

    it("a module filter that leaves out both modules adds nothing", async () => {
      const collected = await collectAuditResults({ projectRoot: root, modules: ["env-guard"] });
      expect(collected.notAnalysed).toBeUndefined();
    });
  });
});
