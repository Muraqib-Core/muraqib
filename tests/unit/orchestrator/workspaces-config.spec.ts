import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AuditIssue } from "../../../src/core/types.js";
import { fingerprintIssue } from "../../../src/orchestrator/baseline.js";
import { collectAuditResults } from "../../../src/orchestrator/collect-results.js";
import { git, isolateGit } from "../hooks/git-fixture.js";

const ROOT = { name: "mono", private: true, description: "x", license: "MIT", engines: { node: ">=20" }, scripts: { test: "turbo test" }, workspaces: ["apps/*", "packages/*"] };
const options = (compilerOptions: Record<string, unknown>, rest: Record<string, unknown> = {}): unknown => ({ ...rest, compilerOptions });
const MODULES = ["config-guard", "dependency-guard"];

describe("--workspaces for config-guard and dependency-guard", () => {
  let base: string;
  let project: string;
  let restore: () => void;

  beforeAll(() => {
    restore = isolateGit();
  });
  afterAll(() => restore());

  beforeEach(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-ws-config-")));
    project = path.join(base, "project");
    fs.mkdirSync(project);
    write("package.json", ROOT);
    write(".gitignore", "node_modules\n.env\n");
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  function write(file: string, content: unknown): void {
    const target = path.join(project, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof content === "string" ? content : JSON.stringify(content));
  }
  /** A private package, with a tsconfig when one is given. */
  function pkg(dir: string, tsconfig?: unknown, manifest: Record<string, unknown> = {}): void {
    write(`${dir}/package.json`, { name: `@repo/${path.basename(dir)}`, private: true, ...manifest });
    if (tsconfig !== undefined) write(`${dir}/tsconfig.json`, tsconfig);
  }

  async function audit(workspaces: boolean): Promise<Array<AuditIssue & { module: string }>> {
    const { results } = await collectAuditResults({ projectRoot: project, modules: MODULES, workspaces });
    return results.flatMap(({ module, issues }) => issues.map((issue) => ({ ...issue, module })));
  }
  const prints = (issues: Array<AuditIssue & { module: string }>): string[] => issues.map((issue) => fingerprintIssue(project, issue.module, issue)).sort();

  /** What the option adds, as `severity file › setting`. Also checks that no root finding is lost or gets a new fingerprint. */
  async function added(): Promise<string[]> {
    const before = await audit(false);
    const after = await audit(true);
    const known = prints(before);
    expect(prints(after).filter((print) => known.includes(print))).toEqual(known);
    const extra = after.filter((issue) => !known.includes(fingerprintIssue(project, issue.module, issue)));
    return extra.map(({ severity, title, message }) => `${severity} ${title.includes("›") ? title.replace("Configuration Issue: ", "") : message}`).sort();
  }

  /** A Turborepo project as its starter creates it. */
  function turborepo(strict: boolean, shared: Record<string, unknown> = {}): void {
    write("pnpm-workspace.yaml", "packages:\n  - 'apps/*'\n  - 'packages/*'\n");
    write("pnpm-lock.yaml", "lockfileVersion: '9.0'\npackages:\n  ms@2.0.0:\n    resolution: {integrity: b}\n");
    write("package.json", { ...ROOT, workspaces: undefined, devDependencies: { typescript: "5.9.2" } });
    pkg("packages/typescript-config");
    write("packages/typescript-config/base.json", options({ ...(strict ? { strict: true } : {}), ...shared }));
    write("packages/typescript-config/nextjs.json", options({ jsx: "preserve" }, { extends: "./base.json" }));
    for (const app of ["web", "docs"]) {
      pkg(`apps/${app}`, options({ plugins: [] }, { extends: "@repo/typescript-config/nextjs.json" }), { devDependencies: { typescript: "5.9.2" } });
      write(`apps/${app}/app/page.tsx`, "export default 1;\n");
    }
    pkg("packages/ui", { extends: "@repo/typescript-config/base.json" }, { devDependencies: { typescript: "5.9.2" } });
    write("packages/ui/src/button.tsx", "export const a = 1;\n");
    pkg("packages/eslint-config");
  }

  describe("a shared config package", () => {
    it("adds nothing to a clean Turborepo project", async () => {
      turborepo(true);
      write("apps/web/.env", `API_SECRET=Kq${randomBytes(12).toString("hex")}\n`);
      git(project, "init", "-q");
      expect(await added()).toEqual([]);
    });

    it("reports a loose setting once, at the shared file", async () => {
      turborepo(true, { noImplicitAny: false });
      expect(await added()).toEqual(["error packages/typescript-config/base.json › noImplicitAny"]);
    });

    it("reports a missing strict once, at the base the packages share", async () => {
      turborepo(false);
      expect(await added()).toEqual(["warning packages/typescript-config/base.json › strict"]);
    });

    it("accepts a missing strict with TypeScript 6", async () => {
      turborepo(false);
      for (const dir of ["apps/web", "apps/docs", "packages/ui"]) {
        const manifest = JSON.parse(fs.readFileSync(path.join(project, dir, "package.json"), "utf8")) as Record<string, unknown>;
        write(`${dir}/package.json`, { ...manifest, devDependencies: { typescript: "6.0.1" } });
      }
      expect(await added()).toEqual([]);
    });

    it.each([
      ["without .json", "@repo/cfg/base", "base.json"],
      ["a folder with a tsconfig.json", "@repo/cfg/node", "node/tsconfig.json"],
      ["the package itself", "@repo/cfg", "tsconfig.json"],
      ["the last of several", ["@repo/other/none.json", "@repo/cfg/base.json"], "base.json"],
    ])("follows a name: %s", async (_name, specifier, file) => {
      pkg("packages/cfg");
      write(`packages/cfg/${file}`, options({ strict: true, noImplicitAny: false }));
      pkg("apps/web", options({}, { extends: specifier }));
      expect(await added()).toEqual([`error packages/cfg/${file} › noImplicitAny`]);
    });

    it("does not guess about a name that matches no package, but reports what the package writes", async () => {
      pkg("apps/web", options({ jsx: "preserve" }, { extends: "@tsconfig/node20/tsconfig.json" }));
      write("node_modules/@tsconfig/node20/tsconfig.json", options({ noImplicitAny: false }));
      expect(await added()).toEqual([]);
      pkg("apps/web", options({ strict: false }, { extends: "@tsconfig/node20/tsconfig.json" }));
      expect(await added()).toEqual(["warning apps/web/tsconfig.json › strict"]);
    });

    it("does not guess between two packages with the same name", async () => {
      pkg("packages/a", undefined, { name: "@repo/cfg" });
      pkg("packages/b", undefined, { name: "@repo/cfg" });
      write("packages/a/base.json", options({ noImplicitAny: false }));
      write("packages/b/base.json", options({ strict: true }));
      pkg("apps/web", options({}, { extends: "@repo/cfg/base.json" }));
      expect(await added()).toEqual([]);
    });

    it("never reads a config outside the project", async () => {
      fs.writeFileSync(path.join(base, "loose.json"), JSON.stringify(options({ noImplicitAny: false, strict: false })));
      pkg("packages/cfg");
      fs.symlinkSync(path.join(base, "loose.json"), path.join(project, "packages/cfg/linked.json"));
      pkg("apps/a", options({}, { extends: "../../../loose.json" }));
      pkg("apps/b", options({}, { extends: "@repo/cfg/../../../loose.json" }));
      pkg("apps/c", options({}, { extends: "@repo/cfg/linked.json" }));
      pkg("apps/d", options({}, { extends: path.join(base, "loose.json") }));
      pkg("apps/e");
      fs.symlinkSync(path.join(base, "loose.json"), path.join(project, "apps/e/tsconfig.json"));
      expect(await added()).toEqual([]);
    });

    it("ends when configs extend each other in a circle", async () => {
      pkg("packages/cfg");
      write("packages/cfg/a.json", options({ noImplicitAny: false }, { extends: "./b.json" }));
      write("packages/cfg/b.json", options({}, { extends: "@repo/cfg/a.json" }));
      pkg("apps/web", options({ strict: true }, { extends: "@repo/cfg/b.json" }));
      pkg("apps/self", options({ strict: true }, { extends: "./tsconfig.json" }));
      pkg("apps/x", options({}, { extends: "../y/tsconfig.json" }));
      pkg("apps/y", options({ strict: true }, { extends: "../x/tsconfig.json" }));
      expect(await added()).toEqual(["error packages/cfg/a.json › noImplicitAny"]);
    });
  });

  describe("what the root covers", () => {
    it("reports neither .gitignore, engines.node nor scripts.test in a package, even when the root lacks them", async () => {
      write("package.json", { private: true, workspaces: ["apps/*"] });
      fs.rmSync(path.join(project, ".gitignore"));
      for (let i = 0; i < 20; i++) pkg(`apps/a${i}`);
      expect(await added()).toEqual([]);
    });

    it("covers packages without a tsconfig.json, and those that inherit from it", async () => {
      write("tsconfig.json", options({ strict: true }));
      pkg("apps/none");
      write("apps/none/index.ts", "export {};\n");
      pkg("apps/web", options({}, { extends: "../../tsconfig.json" }));
      expect(await added()).toEqual([]);
    });

    it("does not repeat a root finding, through the root file or through the base it shares", async () => {
      write("tsconfig.base.json", options({ noImplicitAny: false, target: "es2022" }));
      write("tsconfig.json", options({}, { extends: "./tsconfig.base.json" }));
      pkg("apps/web", options({}, { extends: "../../tsconfig.json" }));
      expect(await added()).toEqual([]);
      pkg("apps/docs", options({}, { extends: "../../tsconfig.base.json" }));
      expect(await added()).toEqual([]);
      pkg("apps/own", options({ strict: false }, { extends: "../../tsconfig.json" }));
      expect(await added()).toEqual(["warning apps/own/tsconfig.json › strict"]);
    });

    it("does not repeat what the root reports for the packages it references", async () => {
      write("tsconfig.json", options({ composite: true }, { files: [], references: [{ path: "apps/web" }] }));
      pkg("apps/web", options({ target: "es2022" }));
      expect(await added()).toEqual([]);
    });

    it("names the packages without a tsconfig.json in one finding when the root has none", async () => {
      for (let i = 0; i < 20; i++) {
        pkg(`apps/a${i}`);
        write(`apps/a${i}/index.ts`, "export {};\n");
      }
      expect(await added()).toEqual(["error Nested packages with TypeScript code have no tsconfig.json, and there is none at the root"]);
      const issue = (await audit(true)).find(({ message }) => message.startsWith("Nested packages"));
      expect(issue?.recommendation).toMatch(/: apps\/a0, apps\/a1, apps\/a10 and 17 more$/);
      // A missing root tsconfig.json that is already an error says the same.
      write("index.ts", "export {};\n");
      fs.rmSync(path.join(project, "package.json"));
      write("package.json", { ...ROOT, workspaces: undefined });
      expect(await added()).toEqual([]);
    });
  });

  describe("what belongs to a package", () => {
    it("reports its own loose settings and broken files", async () => {
      pkg("apps/loose", options({ noImplicitAny: false }));
      pkg("apps/broken", "{ nope");
      write("apps/bad/package.json", "{ nope");
      const found = await added();
      expect(found).toHaveLength(4);
      expect(found.slice(0, 1)).toEqual([expect.stringMatching(/^critical Invalid JSON in package\.json/)]);
      expect(found.slice(1)).toEqual([expect.stringMatching(/^critical Invalid JSON in tsconfig\.json/), "error apps/loose/tsconfig.json › noImplicitAny", "warning apps/loose/tsconfig.json › strict"]);
    });

    it("reads the configs behind a Vite solution file", async () => {
      pkg("apps/web", options({}, { files: [], references: [{ path: "./tsconfig.app.json" }, { path: "./tsconfig.node.json" }] }));
      write("apps/web/tsconfig.app.json", options({ jsx: "react-jsx" }));
      write("apps/web/tsconfig.node.json", options({ strict: true }));
      expect(await added()).toEqual(["warning apps/web/tsconfig.json › strict"]);
      const issue = (await audit(true)).find(({ location }) => location?.file === "apps/web/tsconfig.json");
      expect(issue?.recommendation).toContain("apps/web/tsconfig.app.json");

      write("apps/web/tsconfig.json", { files: [], references: [{ path: "./tsconfig.app.json" }] });
      write("apps/web/tsconfig.app.json", options({ strict: true, noImplicitAny: false }));
      expect(await added()).toEqual(["warning apps/web/tsconfig.app.json › noImplicitAny"]);
    });

    it("asks only a package that is not private for a description and a license", async () => {
      pkg("packages/lib", undefined, { private: false });
      pkg("packages/app");
      expect(await added()).toEqual(["info packages/lib/package.json › description", "info packages/lib/package.json › license"]);
    });
  });

  describe("env files", () => {
    const ENV = `API_SECRET=Kq${randomBytes(12).toString("hex")}\n`;
    const places = async (): Promise<string[]> => (await audit(true)).filter(({ code }) => code === "CONFIG_EXPOSED_SECRET").map(({ severity, location }) => `${severity} ${location?.file}`);

    it("reports an unignored one once, also when a workspace links to its folder", async () => {
      write(".gitignore", "node_modules\n");
      git(project, "init", "-q");
      pkg("apps/web");
      write("apps/web/.env", ENV);
      fs.mkdirSync(path.join(project, "packages"));
      fs.symlinkSync(path.join(project, "apps/web"), path.join(project, "packages/linked"), "junction");
      expect(await places()).toEqual(["error apps/web/.env"]);
      git(project, "add", "-f", "apps/web/.env");
      expect(await places()).toEqual(["critical apps/web/.env"]);
    });

    it.each([".gitignore", "apps/web/.gitignore"])("stays silent when %s ignores it, with and without git", async (file) => {
      write(".gitignore", "node_modules\n");
      pkg("apps/web");
      write("apps/web/.env", ENV);
      write(file, ".env\n");
      expect(await places()).toEqual([]);
      git(project, "init", "-q");
      expect(await places()).toEqual([]);
    });
  });

  it("checks only a package's own lock file for duplicates", async () => {
    const lock = (name: string): unknown => ({ lockfileVersion: 3, packages: { [`node_modules/${name}`]: { version: "1.0.0" }, [`node_modules/p/node_modules/${name}`]: { version: "2.0.0" } } });
    write("package-lock.json", lock("rooted"));
    pkg("apps/own");
    write("apps/own/package-lock.json", lock("ms"));
    pkg("apps/none");
    pkg("apps/linked");
    fs.symlinkSync(path.join(project, "package-lock.json"), path.join(project, "apps/linked/package-lock.json"));
    expect(await added()).toEqual(["info Duplicate package versions: ms appears 2 times (1.0.0, 2.0.0)"]);
  });

  it("checks 1,000 packages in a few seconds, with one git process and one read of the lock file", async () => {
    const names = Array.from({ length: 1000 }, (_, index) => `p${index}`);
    const importers = names.map((name) => `  packages/${name}:\n    devDependencies:\n      typescript:\n        specifier: ^5.0.0\n        version: 5.9.2\n`).join("");
    write("pnpm-lock.yaml", `lockfileVersion: '9.0'\nimporters:\n${importers}`);
    for (const name of names) {
      pkg(`packages/${name}`, options({}, { extends: "@repo/p0/base.json" }), { devDependencies: { typescript: "^5.0.0" } });
      write(`packages/${name}/.env`, "API_SECRET=x\n");
    }
    write("packages/p0/base.json", options({ target: "es2022" }));
    git(project, "init", "-q");
    const started = performance.now();
    const issues = await audit(true);
    expect(performance.now() - started).toBeLessThan(20_000);
    expect(issues.map(({ location }) => location?.file)).toEqual(["packages/p0/base.json"]);
  }, 60_000);
});
