import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { auditExitCode } from "../../../src/core/audit-exit-code.js";
import { ConfigGuard } from "../../../src/core/config-guard.js";
import type { AuditIssue } from "../../../src/core/types.js";
import { fingerprintIssue } from "../../../src/orchestrator/baseline.js";

const CLEAN = { name: "app", private: true, description: "d", license: "MIT", engines: { node: ">=20" }, scripts: { test: "vitest" } };
const STRICT = { compilerOptions: { strict: true } };
const LOOSE = { compilerOptions: { strict: false } };
const PATHS = { paths: { "@/*": ["./src/*"] } };

/** A tsconfig.json as Vite and shadcn create it: it compiles nothing itself. */
const solution = (...references: string[]): Record<string, unknown> => ({
  files: [],
  references: references.map((reference) => ({ path: reference })),
  compilerOptions: PATHS,
});

describe("ConfigGuard and tsconfig references", () => {
  let base: string;
  let project: string;

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-config-references-"));
    project = path.join(base, "project");
    fs.mkdirSync(project);
    write(".gitignore", "node_modules\n");
    write("package.json", CLEAN);
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  function write(file: string, content: unknown): void {
    const target = path.join(project, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof content === "string" ? content : JSON.stringify(content));
  }

  const audit = async (): Promise<AuditIssue[]> => (await new ConfigGuard({ projectRoot: project }).run()).issues;
  const titles = async (): Promise<string[]> => (await audit()).map((issue) => issue.title.replace("Configuration Issue: ", ""));
  const WARNING = ["tsconfig.json › strict"];

  it("accepts a solution file when every referenced config is strict", async () => {
    write("tsconfig.json", solution("./tsconfig.app.json", "./packages/node"));
    write("tsconfig.app.json", STRICT);
    write("packages/base.json", STRICT);
    write("packages/node/tsconfig.json", { extends: "../base.json" });
    expect(await titles()).toEqual([]);
  });

  it("keeps the warning when one referenced config is not strict, and names that config", async () => {
    write("tsconfig.json", solution("./tsconfig.app.json", "./tsconfig.node.json"));
    write("tsconfig.app.json", STRICT);
    write("tsconfig.node.json", LOOSE);
    const issues = await audit();
    expect(issues.map((issue) => issue.recommendation)).toEqual(['Set "strict": true in the compilerOptions of tsconfig.node.json']);
    // Recorded before references were followed: a change here makes accepted findings reappear as new.
    expect(issues.map((issue) => fingerprintIssue(project, "config-guard", issue))).toEqual(["a42dffebd2d77396"]);
  });

  it("names three configs at most", async () => {
    write("tsconfig.json", solution("a.json", "b.json", "c.json", "d.json", "e.json"));
    expect((await audit())[0]?.recommendation).toBe('Set "strict": true in the compilerOptions of a.json, b.json, c.json and 2 more');
  });

  it.each([
    ["an empty references list", { files: [], references: [], compilerOptions: PATHS }],
    ["references without a path", { files: [], references: [{}, 1], compilerOptions: PATHS }],
    ["a circular reference only", solution(".")],
    ["a missing config", solution("./tsconfig.app.json", "./missing.json")],
    ["a broken config", solution("./tsconfig.app.json", "./broken.json")],
    ["files of its own (no files list)", { ...solution("./tsconfig.app.json"), files: undefined }],
    ["files of its own (include)", { ...solution("./tsconfig.app.json"), include: ["src"] }],
    ["files of its own (inherited include)", { ...solution("./tsconfig.app.json"), extends: "./base.json" }],
    ["a broken base", { ...solution("./tsconfig.app.json"), extends: "./broken.json" }],
  ])("keeps the warning for a tsconfig.json with %s", async (_name, config) => {
    write("tsconfig.json", config);
    write("tsconfig.app.json", STRICT);
    write("broken.json", "{ broken");
    write("base.json", { include: ["src"] });
    expect(await titles()).toEqual(WARNING);
  });

  it("follows a referenced solution file, and stops at circular references", async () => {
    write("tsconfig.json", solution("./packages"));
    write("packages/tsconfig.json", solution("./web", ".."));
    write("packages/web/tsconfig.json", STRICT);
    expect(await titles()).toEqual([]);
    write("packages/web/tsconfig.json", LOOSE);
    expect(await titles()).toEqual(WARNING);
    write("packages/tsconfig.json", solution(".."));
    expect(await titles()).toEqual(WARNING);
  });

  it.skipIf(process.platform === "win32")("does not trust a referenced config that links outside the project", async () => {
    fs.writeFileSync(path.join(base, "outside.json"), JSON.stringify(STRICT));
    fs.symlinkSync(path.join(base, "outside.json"), path.join(project, "tsconfig.app.json"));
    write("tsconfig.json", solution("./tsconfig.app.json"));
    expect(await titles()).toEqual(WARNING);
  });

  describe("noImplicitAny: false behind a solution file", () => {
    const ANY = { compilerOptions: { strict: true, noImplicitAny: false } };
    /** Only `files: []` and `references`, as Vite creates it. */
    const bare = (...references: string[]): Record<string, unknown> => ({ ...solution(...references), compilerOptions: undefined });
    const found = async (): Promise<string[]> => (await audit()).map((issue) => `${issue.severity} ${issue.title.replace("Configuration Issue: ", "")} @ ${issue.location?.file}`);
    const at = (file: string): string => `warning ${file} › noImplicitAny @ ${file}`;

    it("is a warning at the config that writes it, so the run still passes", async () => {
      write("tsconfig.json", bare("./tsconfig.app.json", "./tsconfig.node.json"));
      write("tsconfig.app.json", ANY);
      write("tsconfig.node.json", STRICT);
      expect(await found()).toEqual([at("tsconfig.app.json")]);
      expect(auditExitCode([await new ConfigGuard({ projectRoot: project }).run()], "error")).toBe(0);
    });

    it("names a shared base once, and the last base that writes it", async () => {
      write("tsconfig.json", bare("./a.json", "./b.json", "./c.json"));
      write("base.json", ANY);
      write("other.json", { compilerOptions: { noImplicitAny: true } });
      write("a.json", { extends: "./base.json" });
      write("b.json", { extends: ["./other.json", "./base.json"], compilerOptions: { jsx: "react" } });
      write("c.json", { extends: ["./base.json", "./other.json"] });
      expect(await found()).toEqual([at("base.json")]);
    });

    it("stays an error in tsconfig.json itself, without a second finding for configs that extend it", async () => {
      write("tsconfig.json", { ...bare("./a.json"), compilerOptions: { noImplicitAny: false } });
      write("a.json", { extends: "./tsconfig.json", include: ["src"], compilerOptions: { strict: true } });
      expect(await found()).toEqual(["error tsconfig.json › noImplicitAny @ tsconfig.json"]);
    });

    it("says nothing when the setting is on or missing, the config is unreadable, or tsconfig.json compiles files itself", async () => {
      write("tsconfig.json", bare("./a.json", "./b.json"));
      write("a.json", { compilerOptions: { strict: true, noImplicitAny: true } });
      write("b.json", STRICT);
      expect(await found()).toEqual([]);
      write("b.json", "{ broken");
      expect(await found()).toEqual([]);
      write("b.json", ANY);
      write("tsconfig.json", { ...bare("./b.json"), include: ["src"], compilerOptions: { strict: true } });
      expect(await found()).toEqual([]);
    });

    it.skipIf(process.platform === "win32")("does not read a config that links outside the project", async () => {
      fs.writeFileSync(path.join(base, "outside.json"), JSON.stringify(ANY));
      fs.symlinkSync(path.join(base, "outside.json"), path.join(project, "a.json"));
      write("tsconfig.json", bare("./a.json"));
      expect(await found()).toEqual([]);
    });

    it("is reported once when two references, or two solution files, lead to the same config", async () => {
      write("tsconfig.json", bare("./a.json", "a.json", "./packages"));
      write("packages/tsconfig.json", bare("../a.json"));
      write("a.json", ANY);
      expect(await found()).toEqual([at("a.json")]);
    });

    it.each([
      ["other options", PATHS, WARNING],
      ["strict", { strict: true }, []],
      ["no option in it", {}, WARNING],
      ["the same setting", { strict: true, noImplicitAny: false }, ["tsconfig.json › noImplicitAny"]],
    ])("does not look behind a tsconfig.json with its own compilerOptions: %s", async (_name, compilerOptions, expected) => {
      write("tsconfig.json", { ...bare("./a.json"), compilerOptions });
      write("a.json", { compilerOptions: { noImplicitAny: false } });
      expect(await titles()).toEqual(expected);
    });

    it("survives circular references and a circular extends, and still reads the other configs", async () => {
      write("tsconfig.json", bare(".", "./packages"));
      write("packages/tsconfig.json", bare("..", ".", "../a.json"));
      write("a.json", { extends: "./b.json", ...ANY });
      write("b.json", { extends: "./a.json" });
      expect(await found()).toEqual([at("a.json")]);
      write("tsconfig.json", bare("."));
      expect(await found()).toEqual([]);
    });

    it("skips a missing file or folder, and still reads the other configs", async () => {
      write("tsconfig.json", bare("./missing.json", "./missing-folder", "./a.json"));
      write("a.json", ANY);
      expect(await found()).toEqual([at("a.json")]);
    });

    it("has the path from the project root in a split project, and one finding per file", async () => {
      fs.rmSync(path.join(project, "package.json"));
      for (const app of ["backend", "frontend"]) write(`${app}/package.json`, CLEAN);
      write("backend/tsconfig.json", ANY);
      write("frontend/tsconfig.json", bare("./tsconfig.app.json", "../shared"));
      write("frontend/tsconfig.app.json", ANY);
      write("shared/tsconfig.json", ANY);
      write("tsconfig.json", bare("./backend", "./frontend"));
      expect(await found()).toEqual([
        "error backend/tsconfig.json › noImplicitAny @ backend/tsconfig.json",
        at("frontend/tsconfig.app.json"),
        at("shared/tsconfig.json"),
      ]);
    });
  });

  describe("in a split project", () => {
    beforeEach(() => {
      fs.rmSync(path.join(project, "package.json"));
      for (const app of ["backend", "frontend"]) write(`${app}/package.json`, CLEAN);
      write("backend/tsconfig.json", STRICT);
    });

    it("judges the solution file of an app by its references", async () => {
      write("frontend/tsconfig.json", solution("./tsconfig.app.json"));
      write("frontend/tsconfig.app.json", STRICT);
      expect(await titles()).toEqual([]);
      write("frontend/tsconfig.app.json", LOOSE);
      const issues = await audit();
      expect(issues.map((issue) => [issue.location?.file, issue.recommendation])).toEqual([
        ["frontend/tsconfig.json", 'Set "strict": true in the compilerOptions of frontend/tsconfig.app.json'],
      ]);
    });

    it("reports a loose app exactly once, at the app, when the root references it", async () => {
      write("tsconfig.json", solution("./backend", "./frontend"));
      write("frontend/tsconfig.json", LOOSE);
      expect(await titles()).toEqual(["frontend/tsconfig.json › strict"]);
      write("frontend/tsconfig.json", STRICT);
      expect(await titles()).toEqual([]);
    });

    it("reports it at the app also when the app extends the root file", async () => {
      write("frontend/tsconfig.json", { extends: "../tsconfig.json", files: ["a.ts"], compilerOptions: { jsx: "react" } });
      write("tsconfig.json", solution("./backend", "./frontend"));
      expect(await titles()).toEqual(["frontend/tsconfig.json › strict"]);
      write("tsconfig.json", { files: [], references: [{ path: "./frontend" }] });
      expect(await titles()).toEqual(["frontend/tsconfig.json › strict"]);
    });

    it("keeps the root warning when the app itself has no finding", async () => {
      write("tsconfig.json", solution("./backend", "./frontend"));
      write("frontend/tsconfig.json", {});
      expect(await titles()).toEqual(WARNING);
    });

    it("keeps the root warning for a loose config that is not an app", async () => {
      write("tsconfig.json", solution("./frontend", "./shared"));
      write("frontend/tsconfig.json", LOOSE);
      write("shared/tsconfig.json", LOOSE);
      const issues = await audit();
      expect(issues.map((issue) => issue.location?.file)).toEqual(["tsconfig.json", "frontend/tsconfig.json"]);
      expect(issues[0]?.recommendation).toBe('Set "strict": true in the compilerOptions of shared/tsconfig.json');
    });
  });
});
