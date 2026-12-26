import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { ConfigGuard, performConfigAudit } from "../../../src/core/config-guard.js";
import { writeFileSync, mkdirSync, mkdtempSync, rmSync } from "fs";
import { join } from "path";

describe("Config Guard", () => {
  let tempDir: string;

  beforeEach(() => {
    // mkdtemp gives every test its own directory; a Date.now() name collides when two spec files start in the same millisecond.
    tempDir = mkdtempSync(join(process.cwd(), ".temp-config-test-"));
  });

  afterEach(() => {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  });

  it("detects missing critical configs", () => {
    const result = performConfigAudit(tempDir);
    expect(result.isHealthy).toBe(false);
    expect(
      result.issues.some((i) => i.type === "missing_config")
    ).toBe(true);
  });

  describe("without any package.json", () => {
    const audit = async () => (await new ConfigGuard({ projectRoot: tempDir }).execute()).issues;

    it.each([["an empty folder", {}], ["a Python project", { "main.py": "x = 1" }], ["TypeScript files", { "src/a.ts": "export const a = 1;" }]])(
      "reports one error that says where it looked: %s",
      async (_, files) => {
        for (const [file, content] of Object.entries(files)) {
          mkdirSync(join(tempDir, file, ".."), { recursive: true });
          writeFileSync(join(tempDir, file), content);
        }
        const issues = await audit();
        expect(issues).toHaveLength(1);
        expect(issues[0]).toMatchObject({ code: "CONFIG_MISSING_CONFIG", severity: "error", title: "No package.json found", location: { file: "package.json" } });
        expect(issues[0]?.message).toContain("up to two levels below");
        expect(issues[0]?.message).not.toContain(tempDir);
        expect(issues[0]?.recommendation).toContain("-p <path>");
      }
    );

    it("still checks the files that are there", async () => {
      writeFileSync(join(tempDir, "tsconfig.json"), "{ broken");
      expect((await audit()).map((i) => i.code).sort()).toEqual(["CONFIG_INVALID_JSON", "CONFIG_MISSING_CONFIG"]);
    });

    it("says nothing about it when a nested app has one", async () => {
      mkdirSync(join(tempDir, "backend"));
      writeFileSync(join(tempDir, "backend", "package.json"), "{}");
      expect((await audit()).some((i) => i.title === "No package.json found")).toBe(false);
    });
  });

  it("keeps other missing critical configs at error severity (TypeScript project)", async () => {
    writeFileSync(join(tempDir, "package.json"), JSON.stringify({ devDependencies: { typescript: "^5.0.0" } }));
    mkdirSync(join(tempDir, "lib"));
    writeFileSync(join(tempDir, "lib", "index.ts"), "export const a = 1;");
    const result = await new ConfigGuard({ projectRoot: tempDir }).execute();
    expect(result.issues.find((i) => i.title.includes("tsconfig.json"))?.severity).toBe("error");
  });

  it.each(["eslint.config.js", "eslint.config.mjs", "eslint.config.cjs", "eslint.config.ts"])(
    "does not require .eslintignore when %s is present (ESLint 9 flat config)",
    (name) => {
      writeFileSync(join(tempDir, name), "export default [];");
      const result = performConfigAudit(tempDir);
      expect(result.configFiles.missing).not.toContain(".eslintignore");
      expect(result.issues.some((i) => i.file === ".eslintignore")).toBe(false);
      expect(result.configFiles.found).toContain(name);
    }
  );

  describe(".eslintignore is optional for every ESLint setup", () => {
    const writePackage = (pkg: Record<string, unknown>): void => writeFileSync(join(tempDir, "package.json"), JSON.stringify(pkg));
    const expectNotRequested = (): void => {
      const result = performConfigAudit(tempDir);
      expect(result.configFiles.missing).not.toContain(".eslintignore");
      expect(result.issues.some((i) => i.file === ".eslintignore")).toBe(false);
    };

    it.each([
      ["no ESLint at all", { name: "cjs-app", dependencies: { express: "^4.0.0" } }],
      ["eslint 8 in dependencies", { dependencies: { eslint: "^8.0.0" } }],
      ["eslint 8 in devDependencies", { devDependencies: { eslint: "^8.0.0" } }],
      ["eslint 9 without a root config (monorepo)", { devDependencies: { eslint: "^9.23.0" } }],
      ["an eslintConfig field", { eslintConfig: { root: true } }],
    ])("is not requested with %s", (_label, pkg) => {
      writePackage(pkg);
      expectNotRequested();
    });

    it.each([".eslintrc", ".eslintrc.json", ".eslintrc.cjs", ".eslintrc.yml"])("is not requested with a %s file", (name) => {
      writeFileSync(join(tempDir, name), "{}");
      expectNotRequested();
    });

    it("is not requested without a package.json either", () => {
      expectNotRequested();
    });

    it("is still listed as found when it exists", () => {
      writeFileSync(join(tempDir, ".eslintignore"), "dist\n");
      expect(performConfigAudit(tempDir).configFiles.found).toContain(".eslintignore");
    });
  });

  it("validates valid package.json", () => {
    const packageJson = {
      name: "test-project",
      version: "1.0.0",
      description: "Test project",
      license: "MIT",
      engines: { node: ">=18.0.0" },
      scripts: { test: "vitest" },
    };

    writeFileSync(join(tempDir, "package.json"), JSON.stringify(packageJson));
    const result = performConfigAudit(tempDir);

    const packageIssues = result.issues.filter((i) => i.file === "package.json");
    expect(packageIssues.length).toBe(0);
  });

  it("detects invalid JSON in package.json", () => {
    writeFileSync(join(tempDir, "package.json"), "{ invalid json }");
    const result = performConfigAudit(tempDir);

    expect(result.issues.some((i) => i.type === "invalid_json")).toBe(true);
  });

  it("detects missing package.json fields", () => {
    const packageJson = {
      name: "test-project",
      version: "1.0.0",
    };

    writeFileSync(join(tempDir, "package.json"), JSON.stringify(packageJson));
    const result = performConfigAudit(tempDir);

    const missingIssues = result.issues.filter(
      (i) => i.type === "missing_config"
    );
    expect(missingIssues.length).toBeGreaterThan(0);
  });

  it("detects unsafe TypeScript config", () => {
    const tsconfig = {
      compilerOptions: {
        strict: false,
        noImplicitAny: false,
      },
    };

    writeFileSync(join(tempDir, "tsconfig.json"), JSON.stringify(tsconfig));
    const result = performConfigAudit(tempDir);

    expect(
      result.issues.some((i) => i.setting === "noImplicitAny")
    ).toBe(true);
  });

  it("accepts safe TypeScript config", () => {
    const tsconfig = {
      compilerOptions: {
        strict: true,
        noImplicitAny: true,
        target: "ES2022",
        module: "ESNext",
      },
    };

    writeFileSync(join(tempDir, "tsconfig.json"), JSON.stringify(tsconfig));
    const result = performConfigAudit(tempDir);

    const typeScriptIssues = result.issues.filter(
      (i) => i.file === "tsconfig.json"
    );
    expect(typeScriptIssues.length).toBe(0);
  });

  it("finds both found and missing configs", () => {
    const packageJson = {
      name: "test",
      version: "1.0.0",
      engines: { node: ">=18.0.0" },
      scripts: { test: "vitest" },
    };

    writeFileSync(join(tempDir, "package.json"), JSON.stringify(packageJson));
    const result = performConfigAudit(tempDir);

    expect(result.configFiles.found.includes("package.json")).toBe(true);
    expect(result.configFiles.missing.length).toBeGreaterThan(0);
  });

  describe("missing tsconfig.json severity", () => {
    it("is high for projects with typescript in devDependencies and TypeScript sources", () => {
      writeFileSync(join(tempDir, "package.json"), JSON.stringify({ devDependencies: { typescript: "^5" } }));
      mkdirSync(join(tempDir, "lib"));
      writeFileSync(join(tempDir, "lib", "a.ts"), "export const a = 1;");
      expect(performConfigAudit(tempDir).issues.find((i) => i.file === "tsconfig.json")?.severity).toBe("high");
    });

    it("is low when typescript is a devDependency but the project has no TypeScript sources", () => {
      writeFileSync(join(tempDir, "package.json"), JSON.stringify({ devDependencies: { typescript: "^5" } }));
      writeFileSync(join(tempDir, "index.js"), "module.exports = 1;");
      writeFileSync(join(tempDir, "index.d.ts"), "export declare const a: number;");
      mkdirSync(join(tempDir, "test", "types"), { recursive: true });
      writeFileSync(join(tempDir, "test", "types", "a.ts"), "export {};");
      expect(performConfigAudit(tempDir).issues.find((i) => i.file === "tsconfig.json")?.severity).toBe("low");
    });

    it("is info for a JavaScript project whose only TypeScript files are declarations, type tests and examples", async () => {
      writeFileSync(join(tempDir, "package.json"), JSON.stringify({ name: "js-lib", devDependencies: { typescript: "^5.0.0" } }));
      writeFileSync(join(tempDir, "index.d.ts"), "export declare const a: number;\n");
      mkdirSync(join(tempDir, "test", "types"), { recursive: true });
      writeFileSync(join(tempDir, "test", "types", "a.test-d.ts"), "export {};\n");
      mkdirSync(join(tempDir, "examples"));
      writeFileSync(join(tempDir, "examples", "demo.ts"), "export {};\n");
      const result = await new ConfigGuard({ projectRoot: tempDir }).execute();
      expect(result.issues.find((i) => i.title.includes("tsconfig.json"))?.severity).toBe("info");
    });

    it("is info when package.json is empty and there are no TypeScript signals", async () => {
      writeFileSync(join(tempDir, "package.json"), "{}");
      const result = await new ConfigGuard({ projectRoot: tempDir }).execute();
      expect(result.issues.find((i) => i.title.includes("tsconfig.json"))?.severity).toBe("info");
    });

    it("is high when .ts files exist in src", () => {
      writeFileSync(join(tempDir, "package.json"), "{}");
      mkdirSync(join(tempDir, "src"));
      writeFileSync(join(tempDir, "src", "a.ts"), "export const a = 1;");
      expect(performConfigAudit(tempDir).issues.find((i) => i.file === "tsconfig.json")?.severity).toBe("high");
    });

    it("is high when .tsx files exist in the root", () => {
      writeFileSync(join(tempDir, "package.json"), "{}");
      writeFileSync(join(tempDir, "App.tsx"), "export default null;");
      expect(performConfigAudit(tempDir).issues.find((i) => i.file === "tsconfig.json")?.severity).toBe("high");
    });

    it("is low (and still recorded as missing) for pure-JS projects", async () => {
      writeFileSync(join(tempDir, "package.json"), JSON.stringify({ name: "js" }));
      writeFileSync(join(tempDir, "index.js"), "module.exports = 1;");
      const audit = performConfigAudit(tempDir);
      expect(audit.configFiles.missing).toContain("tsconfig.json");
      const issue = audit.issues.find((i) => i.file === "tsconfig.json");
      expect(issue).toMatchObject({ type: "missing_config", severity: "low" });
      const result = await new ConfigGuard({ projectRoot: tempDir }).execute();
      expect(result.issues.find((i) => i.title.includes("tsconfig.json"))?.severity).toBe("info");
    });
  });

  it("raises a medium missing_config issue for a missing .gitignore", async () => {
    writeFileSync(join(tempDir, "package.json"), "{}");
    const audit = performConfigAudit(tempDir);
    expect(audit.configFiles.missing).toContain(".gitignore");
    expect(audit.issues.find((i) => i.file === ".gitignore")).toMatchObject({ type: "missing_config", severity: "medium" });
    const result = await new ConfigGuard({ projectRoot: tempDir }).execute();
    expect(result.issues.find((i) => i.title.includes(".gitignore"))?.severity).toBe("warning");
  });

  it("emits semantic tags: config, issue type and setting", async () => {
    writeFileSync(join(tempDir, "package.json"), JSON.stringify({ name: "t" }));
    const result = await new ConfigGuard({ projectRoot: tempDir }).execute();
    const issue = result.issues.find((i) => i.title.includes("scripts.test"));
    expect(issue?.tags).toEqual(["config", "missing_config", "scripts.test"]);
    const noSetting = result.issues.find((i) => i.title.includes(".gitignore"));
    expect(noSetting?.tags).toEqual(["config", "missing_config"]);
  });

  it("reports invalid package.json once and skips field checks", () => {
    writeFileSync(join(tempDir, "package.json"), "{ nope");
    const audit = performConfigAudit(tempDir);
    expect(audit.issues.filter((i) => i.type === "invalid_json" && i.file === "package.json")).toHaveLength(1);
    expect(audit.issues.some((i) => i.file === "package.json" && i.type === "missing_config")).toBe(false);
  });

  it("treats a non-object package.json (e.g. null) as having no fields without crashing", () => {
    writeFileSync(join(tempDir, "package.json"), "null");
    expect(() => performConfigAudit(tempDir)).not.toThrow();
  });

  it("falls back to cwd for an empty or blank projectRoot", () => {
    const blank = performConfigAudit("   ");
    const cwd = performConfigAudit(process.cwd());
    expect(blank.configFiles.found).toEqual(cwd.configFiles.found);
    expect(performConfigAudit("").configFiles.found).toEqual(cwd.configFiles.found);
  });

  it("reports an unreadable tsconfig message without unsafe casts", () => {
    writeFileSync(join(tempDir, "tsconfig.json"), "{ nope");
    const issue = performConfigAudit(tempDir).issues.find((i) => i.type === "invalid_json" && i.file === "tsconfig.json");
    expect(issue?.message).toMatch(/^Invalid JSON in tsconfig\.json: /);
  });
});
