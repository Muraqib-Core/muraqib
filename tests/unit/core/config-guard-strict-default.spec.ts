import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ConfigGuard } from "../../../src/core/config-guard.js";
import { typescriptMajor } from "../../../src/core/helpers/typescript-version.js";

const CLEAN = { name: "app", private: true, description: "d", license: "MIT", engines: { node: ">=20" }, scripts: { test: "vitest" } };
const withTypescript = (range: string): Record<string, unknown> => ({ ...CLEAN, devDependencies: { typescript: range } });
const UNSET = { compilerOptions: { target: "es2022" } };

describe("the strict default of the project's TypeScript version", () => {
  let base: string;
  let project: string;

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-strict-default-"));
    project = path.join(base, "project");
    fs.mkdirSync(path.join(project, ".git"), { recursive: true });
    write(".gitignore", "node_modules\n");
    write("tsconfig.json", UNSET);
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  function write(file: string, content: unknown): void {
    const target = path.join(project, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof content === "string" ? content : JSON.stringify(content));
  }
  const install = (folder: string, version: string, name = "typescript"): void => write(path.join(folder, "node_modules/typescript/package.json"), { name, version });
  const findings = async (): Promise<string[]> =>
    (await new ConfigGuard({ projectRoot: project }).run()).issues.map((issue) => `${issue.severity} ${issue.title.replace("Configuration Issue: ", "")}`);
  const WARNING = ["warning tsconfig.json › strict"];

  it.each([
    ["^6.0.0", []],
    ["~6.0.3", []],
    ["7.0.0", []],
    ["^6.0.0-beta", []],
    ["^5.6.0", WARNING],
    ["^5.9.0", WARNING],
    [">=5", WARNING],
    ["^5 || ^6", WARNING],
    ["*", WARNING],
    ["latest", WARNING],
    ["catalog:", WARNING],
    ["npm:other-compiler@6.0.0", WARNING],
  ])("without a lock file or node_modules, typescript %s gives %j", async (range, expected) => {
    write("package.json", withTypescript(range));
    expect(await findings()).toEqual(expected);
  });

  it("keeps the warning when the project does not name TypeScript at all", async () => {
    write("package.json", CLEAN);
    expect(await findings()).toEqual(WARNING);
  });

  it("still reports strict: false and noImplicitAny: false with TypeScript 6", async () => {
    write("package.json", withTypescript("^6.0.0"));
    write("tsconfig.json", { compilerOptions: { strict: false, noImplicitAny: false } });
    expect(await findings()).toEqual(["warning tsconfig.json › strict", "error tsconfig.json › noImplicitAny"]);
    write("tsconfig.base.json", { compilerOptions: { strict: false } });
    write("tsconfig.json", { extends: "./tsconfig.base.json", compilerOptions: {} });
    expect(await findings()).toEqual(WARNING);
  });

  it.each([">=5", "^5 || ^6"])("for %s, prefers the installed version, then the lock file, to the lowest allowed one", async (range) => {
    write("package.json", withTypescript(range));
    write("package-lock.json", { lockfileVersion: 3, packages: { "node_modules/typescript": { version: "6.0.3" } } });
    expect(await findings()).toEqual([]);
    install(".", "5.9.2");
    expect(await findings()).toEqual(WARNING);
    install(".", "6.0.3");
    expect(await findings()).toEqual([]);
  });

  it("does not trust an installed version that does not fit package.json, or another package under that name", async () => {
    write("package.json", withTypescript("^5.0.0"));
    install(".", "6.0.3");
    expect(await findings()).toEqual(WARNING);
    write("package.json", CLEAN);
    install(".", "6.0.3", "other-compiler");
    expect(await findings()).toEqual(WARNING);
  });

  it("judges each referenced config by its own TypeScript version", async () => {
    write("package.json", withTypescript("^6.0.0"));
    write("tsconfig.json", { files: [], references: [{ path: "./tsconfig.app.json" }, { path: "./old" }], compilerOptions: {} });
    write("tsconfig.app.json", UNSET);
    write("old/tsconfig.json", UNSET);
    expect(await findings()).toEqual([]);
    write("old/package.json", withTypescript("^5.0.0"));
    expect(await findings()).toEqual(WARNING);
  });

  describe("in a split project", () => {
    beforeEach(() => fs.rmSync(path.join(project, "tsconfig.json")));

    it("uses the version of every app", async () => {
      write("backend/package.json", withTypescript("^5.0.0"));
      write("backend/tsconfig.json", UNSET);
      write("frontend/package.json", withTypescript("^6.0.0"));
      write("frontend/tsconfig.json", UNSET);
      expect(await findings()).toEqual(["warning backend/tsconfig.json › strict"]);
    });

    it("judges a shared root tsconfig by the apps, and warns when one is older than 6", async () => {
      write("tsconfig.json", UNSET);
      write("docs-site/package.json", CLEAN);
      for (const app of ["backend", "frontend"]) {
        write(`${app}/package.json`, withTypescript("^6.0.0"));
        write(`${app}/tsconfig.json`, { extends: "../tsconfig.json" });
      }
      expect(await findings()).toEqual([]);
      write("backend/package.json", withTypescript("^5.0.0"));
      expect(await findings()).toEqual(WARNING);
    });
  });

  it("does not look for TypeScript above the project root", () => {
    fs.mkdirSync(path.join(base, "node_modules/typescript"), { recursive: true });
    fs.writeFileSync(path.join(base, "node_modules/typescript/package.json"), JSON.stringify({ name: "typescript", version: "6.0.3" }));
    expect(typescriptMajor(project, project)).toBeUndefined();
    expect(typescriptMajor(path.join(project, "a/b"), project)).toBeUndefined();
    install(".", "6.0.3");
    expect(typescriptMajor(path.join(project, "a/b"), project)).toBe(6);
  });
});
