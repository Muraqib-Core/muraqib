import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ConfigGuard } from "../../../src/core/config-guard.js";
import { isGitIgnored } from "../../../src/core/helpers/git-protection.js";
import type { AuditIssue } from "../../../src/core/types.js";
import { git, isolateGit } from "../hooks/git-fixture.js";

const CLEAN = JSON.stringify({ name: "app", private: true, engines: { node: ">=20" }, scripts: { test: "vitest" } });
const secret = (): string => `Kq${randomBytes(12).toString("hex")}`;

describe("ConfigGuard and env files of nested apps", () => {
  let project: string;
  let restore: () => void;

  beforeAll(() => {
    restore = isolateGit();
  });
  afterAll(() => restore());

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-nested-env-"));
    write("backend/package.json", CLEAN);
    write("frontend/package.json", CLEAN);
    write(".gitignore", "node_modules\n");
  });

  afterEach(() => {
    fs.rmSync(project, { recursive: true, force: true });
  });

  function write(file: string, content: string): void {
    const target = path.join(project, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  const audit = async (): Promise<AuditIssue[]> => (await new ConfigGuard({ projectRoot: project }).run()).issues;
  const found = async (): Promise<string[]> => (await audit()).map((issue) => `${issue.severity} ${issue.code} ${issue.location?.file}`);
  const EXPOSED = "error CONFIG_EXPOSED_SECRET backend/.env";

  describe.each(["with git", "without git"])("%s", (mode) => {
    beforeEach(() => {
      if (mode === "with git") git(project, "init", "-q");
    });

    it("reports an unignored .env with secrets at its path, without the value", async () => {
      const value = secret();
      write("backend/.env", `API_SECRET=${value}\nPORT=3000\n`);
      expect(await found()).toEqual([EXPOSED]);
      expect(JSON.stringify(await audit()).includes(value)).toBe(false);
    });

    it.each([
      [".gitignore", ".env\n"],
      [".gitignore", "backend/.env\n"],
      ["backend/.gitignore", ".env\n"],
      ["backend/.gitignore", "/.env*\n"],
    ])("stays silent when %s holds %j", async (file, rules) => {
      write("backend/.env", `API_SECRET=${secret()}\n`);
      write(file, rules);
      expect(await found()).toEqual([]);
    });

    it("lets the nearest .gitignore decide", async () => {
      write("backend/.env", `API_SECRET=${secret()}\n`);
      write(".gitignore", ".env\n");
      write("backend/.gitignore", "!.env\n");
      expect(await found()).toEqual([EXPOSED]);
    });

    it("stays silent for templates, files without secrets and folders that are no app", async () => {
      write("backend/.env.example", `API_SECRET=${secret()}\n`);
      write("backend/.env", "PORT=3000\n");
      write("scripts/.env", `API_SECRET=${secret()}\n`);
      expect(await found()).toEqual([]);
    });
  });

  it("reports a tracked file once, as committed", async () => {
    write("backend/.env", `API_SECRET=${secret()}\n`);
    git(project, "init", "-q");
    git(project, "add", "-A");
    expect(await found()).toEqual(["critical CONFIG_EXPOSED_SECRET backend/.env"]);
  });

  it("does not look into nested packages when the root has a package.json", async () => {
    write("package.json", JSON.stringify({ ...JSON.parse(CLEAN), description: "d", license: "MIT" }));
    write("backend/.env", `API_SECRET=${secret()}\n`);
    expect((await found()).filter((line) => line.includes(".env"))).toEqual([]);
  });

  it("still reads the root .gitignore for a root file without git", () => {
    write(".gitignore", "*.log\n.env\n!.env.local\n");
    expect([".env", ".env.local", "a.log", "backend/x.log", "src/a.ts"].map((file) => isGitIgnored(project, file))).toEqual([true, false, true, true, false]);
  });
});
