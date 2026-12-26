import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCli } from "../../../src/cli/index.js";
import { ConfigGuard, performConfigAudit } from "../../../src/core/config-guard.js";
import type { AuditIssue } from "../../../src/core/types.js";
import { DEFAULT_FIXERS } from "../../../src/agent-v2/fix/registry.js";
import { fingerprintIssue } from "../../../src/orchestrator/baseline.js";

/** A package.json with nothing to report. */
const CLEAN = { name: "app", private: true, engines: { node: ">=20" }, scripts: { test: "vitest" } };
const STRICT = { compilerOptions: { strict: true } };

describe("ConfigGuard on projects with nested apps", () => {
  let base: string;
  let project: string;

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-config-apps-"));
    project = path.join(base, "project");
    fs.mkdirSync(project);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(base, { recursive: true, force: true });
  });

  /** Writes a project file; an object is written as JSON. */
  function write(file: string, content: unknown): void {
    const target = path.join(project, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof content === "string" ? content : JSON.stringify(content));
  }

  const audit = async (): Promise<AuditIssue[]> => (await new ConfigGuard({ projectRoot: project }).run()).issues;
  /** `file › setting` (or the message without a setting) of every finding, with its severity. */
  const found = async (): Promise<string[]> =>
    (await audit()).map((issue) => `${issue.severity} ${issue.title.replace("Configuration Issue: ", "")}${issue.title.includes("›") ? "" : `: ${issue.message}`}`);

  it("has nothing to say about clean apps", async () => {
    write(".gitignore", "node_modules\n");
    write("backend/package.json", CLEAN);
    write("apps/web/package.json", CLEAN);
    write("apps/web/tsconfig.json", STRICT);
    expect(await audit()).toEqual([]);
    expect(performConfigAudit(project).configFiles.found).toEqual([".gitignore", "apps/web/package.json", "apps/web/tsconfig.json", "backend/package.json"]);
  });

  it("reports the settings of every app at its own files", async () => {
    write(".gitignore", "");
    write("backend/package.json", {});
    write("frontend/package.json", CLEAN);
    write("frontend/tsconfig.json", { compilerOptions: { noImplicitAny: false } });
    expect(await found()).toEqual([
      "info backend/package.json › description",
      "info backend/package.json › license",
      "warning backend/package.json › engines.node",
      "warning backend/package.json › scripts.test",
      "warning frontend/tsconfig.json › strict",
      "error frontend/tsconfig.json › noImplicitAny",
    ]);
  });

  it("asks for engines.node once per app, and for no publishing fields in a private app", async () => {
    write(".gitignore", "");
    for (const app of ["backend", "frontend"]) write(`${app}/package.json`, { private: true, scripts: { test: "vitest" } });
    expect(await found()).toEqual(["warning backend/package.json › engines.node", "warning frontend/package.json › engines.node"]);
  });

  it("derives the engines.node suggestion from the app first, then from the root", async () => {
    write(".gitignore", "");
    write(".nvmrc", "22\n");
    write("backend/package.json", { private: true, scripts: { test: "x" } });
    write("frontend/package.json", { private: true, scripts: { test: "x" } });
    write("frontend/.nvmrc", "20\n");
    const suggestions = (await audit()).map((issue) => issue.recommendation);
    expect(suggestions[0]).toContain('"node": ">=22.0.0" } to backend/package.json');
    expect(suggestions[1]).toContain('"node": ">=20.0.0" } to frontend/package.json');
  });

  describe(".gitignore", () => {
    const missing = ["warning .gitignore: Critical configuration file missing: .gitignore"];

    beforeEach(() => {
      write("backend/package.json", CLEAN);
      write("frontend/package.json", CLEAN);
    });

    it("is covered when every app has its own", async () => {
      write("backend/.gitignore", "node_modules\n");
      write("frontend/.gitignore", "node_modules\n");
      expect(await found()).toEqual([]);
    });

    it("is reported once, at the root, when an app is not covered", async () => {
      expect(await found()).toEqual(missing);
      write("backend/.gitignore", "node_modules\n");
      expect(await found()).toEqual(missing);
    });

    it("counts in a folder between the root and the app", async () => {
      fs.rmSync(path.join(project, "backend"), { recursive: true });
      fs.rmSync(path.join(project, "frontend"), { recursive: true });
      write("apps/web/package.json", CLEAN);
      write("apps/.gitignore", "node_modules\n");
      expect(await found()).toEqual([]);
    });
  });

  describe("tsconfig.json", () => {
    beforeEach(() => {
      write(".gitignore", "");
      write("backend/package.json", CLEAN);
      write("frontend/package.json", CLEAN);
      write("frontend/src/index.ts", "export {};\n");
    });

    it("is required only for a TypeScript app", async () => {
      expect(await found()).toEqual(["error frontend/tsconfig.json: Critical configuration file missing: tsconfig.json"]);
      expect((await audit())[0]?.recommendation).toBe("Create frontend/tsconfig.json");
    });

    it("at the root covers the apps and is checked itself", async () => {
      write("tsconfig.json", STRICT);
      expect(await found()).toEqual([]);
      write("tsconfig.json", { compilerOptions: { strict: true, noImplicitAny: false } });
      expect(await found()).toEqual(["error tsconfig.json › noImplicitAny"]);
    });

    it("reports a setting inherited from the root once, and one the app writes itself at the app", async () => {
      write("tsconfig.json", { compilerOptions: { noImplicitAny: false } });
      write("frontend/tsconfig.json", { extends: "../tsconfig.json", compilerOptions: { jsx: "react" } });
      expect(await found()).toEqual(["warning tsconfig.json › strict", "error tsconfig.json › noImplicitAny"]);
      write("frontend/tsconfig.json", { extends: "../tsconfig", compilerOptions: { noImplicitAny: false } });
      expect(await found()).toEqual(["warning tsconfig.json › strict", "error tsconfig.json › noImplicitAny", "error frontend/tsconfig.json › noImplicitAny"]);
    });

    it.skipIf(process.platform === "win32")("is not read through a link that leads outside the project", async () => {
      fs.writeFileSync(path.join(base, "outside.json"), "{ broken");
      fs.symlinkSync(path.join(base, "outside.json"), path.join(project, "frontend/tsconfig.json"));
      expect(await found()).toEqual([]);
    });
  });

  it("still checks the other apps when a file of one is not valid JSON", async () => {
    write(".gitignore", "");
    write("backend/package.json", "{ broken");
    write("frontend/package.json", CLEAN);
    write("frontend/tsconfig.json", {});
    write("web/package.json", { ...CLEAN, scripts: {} });
    const issues = await audit();
    expect(issues.map((issue) => [issue.code, issue.location?.file])).toEqual([
      ["CONFIG_INVALID_JSON", "backend/package.json"],
      ["CONFIG_MISSING_CONFIG", "web/package.json"],
    ]);
  });

  it.each(["", "backend/"])("does not ask a PHP project for a test script (%scomposer.json)", async (folder) => {
    write(".gitignore", "");
    write(`${folder}composer.json`, {});
    write(`${folder}package.json`, { private: true, description: "d", license: "MIT" });
    const issues = (await audit()).filter((issue) => issue.severity !== "info");
    expect(issues.map((issue) => issue.title)).toEqual([`Configuration Issue: ${folder}package.json › engines.node`]);
  });

  it("checks only the root when it has a package.json, with the same fingerprints as before", async () => {
    write("package.json", {});
    write("tsconfig.json", { compilerOptions: { noImplicitAny: false } });
    write("backend/package.json", "{ broken");
    // Recorded before nested apps were supported: a change here makes accepted findings reappear as new.
    expect((await audit()).map((issue) => [issue.location?.file, fingerprintIssue(project, "config-guard", issue)])).toEqual([
      [".gitignore", "037d88dd2bc71677"],
      ["tsconfig.json", "a42dffebd2d77396"],
      ["tsconfig.json", "8450f243df028c0e"],
      ["package.json", "64648de77ca07e88"],
      ["package.json", "1e47e59fdd61d366"],
      ["package.json", "8bef54907906a2f8"],
      ["package.json", "97aa349c097da5d6"],
    ]);
  });

  it("leaves the findings of nested apps to a person in muraqib-agent", async () => {
    write("backend/package.json", {});
    write("backend/tsconfig.json", { compilerOptions: { noImplicitAny: false } });
    const nested = (await audit()).filter((issue) => issue.location?.file?.startsWith("backend/") === true);
    expect(nested.length).toBeGreaterThan(4);
    for (const issue of nested) {
      const agentIssue = { id: "x", module: "config-guard", code: issue.code, severity: issue.severity, title: issue.title, message: issue.message, file: issue.location?.file ?? "", tags: [] };
      expect(DEFAULT_FIXERS.filter((fixer) => fixer.handles(agentIssue)), issue.title).toEqual([]);
    }
  });

  describe("exit code of the CLI", () => {
    const exitCode = (): Promise<number> => {
      vi.spyOn(console, "log").mockImplementation(() => undefined);
      vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      // memory-guard measures the test process, not the project.
      return runCli(["audit", "-p", project, "--json", "--no-interactive", "--skip-modules", "memory-guard"]);
    };

    beforeEach(() => {
      write(".gitignore", "node_modules\n");
      write("backend/package.json", CLEAN);
      write("frontend/package.json", CLEAN);
      write("frontend/src/index.ts", "export const answer = 42;\nconsole.info(answer);\n");
    });

    it("is 0 for a split project with no real problems", async () => {
      write("frontend/tsconfig.json", STRICT);
      expect(await exitCode()).toBe(0);
    });

    it("is 1 when a nested tsconfig.json sets noImplicitAny to false", async () => {
      write("frontend/tsconfig.json", { compilerOptions: { strict: true, noImplicitAny: false } });
      expect(await exitCode()).toBe(1);
    });
  });
});
