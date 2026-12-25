import { afterEach, beforeEach, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DependencyGuard, performDependencyAudit } from "../../../src/core/dependency-guard.js";
import { isCommonJsFile } from "../../../src/utils/module-kind.js";

describe("dependency guard", () => {
  let dir = "";

  const write = (rel: string, content: string): void => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-depguard-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  describe("performDependencyAudit", () => {
    test("is clean for a project with no problems", () => {
      write("src/a.ts", `import { b } from "./b";\nexport const a = b;\n`);
      write("src/b.ts", `export const b = 1;\n`);
      write("package.json", JSON.stringify({ dependencies: { x: "^1.0.0" } }));
      const result = performDependencyAudit(dir);
      expect(result.isClean).toBe(true);
      expect(result.reports).toEqual([]);
    });

    test("detects circular imports", () => {
      write("src/a.ts", `import { b } from "./b";\nexport const a = b;\n`);
      write("src/b.ts", `import { a } from "./a";\nexport const b = a;\n`);
      const result = performDependencyAudit(dir);
      expect(result.circularDependencies.length).toBeGreaterThan(0);
      expect(result.reports.some((r) => r.startsWith("Circular dependency detected"))).toBe(true);
    });

    test("resolves explicit index imports when detecting cycles", () => {
      write("src/a.ts", `import { b } from "./lib/index";\nexport const a = b;\n`);
      write("src/lib/index.ts", `import { a } from "../a";\nexport const b = a;\n`);
      expect(performDependencyAudit(dir).circularDependencies.length).toBeGreaterThan(0);
    });

    test("ignores bare package imports and unresolved relative imports", () => {
      write("src/a.ts", `import fs from "fs";\nimport { z } from "./missing";\nexport const a = 1;\n`);
      expect(performDependencyAudit(dir).circularDependencies).toEqual([]);
    });

    test("flags deprecated API usage", () => {
      write(
        "src/old.ts",
        [
          `import fs from "node:fs";`,
          `const u = url.parse("x");`,
          `const b = new Buffer(4);`,
          `fs.exists("a");`,
          `const d = __dirname;`,
          `const r = require("x");`,
        ].join("\n")
      );
      const result = performDependencyAudit(dir);
      expect(result.deprecatedImports.length).toBeGreaterThanOrEqual(4);
      expect(result.reports.join("\n")).toContain("Use new URL() constructor instead");
    });

    test("allows require() in scripts, config and tests folders", () => {
      write("scripts/build.js", `const x = require("x");\n`);
      const result = performDependencyAudit(dir);
      expect(result.deprecatedImports.some((d) => d.includes("require"))).toBe(false);
    });

    describe("require() is the native module system of CommonJS files", () => {
      const requiresReported = (file: string): boolean =>
        performDependencyAudit(dir).deprecatedImports.some((d) => d.includes("require") && d.includes(file));
      const REQUIRE = `const express = require("express");\n`;

      test("a .cjs file is CommonJS whatever the package type; .mjs and .ts never are", () => {
        write("package.json", JSON.stringify({ type: "module" }));
        const cache = new Map<string, boolean>();
        expect(isCommonJsFile(path.join(dir, "src", "a.cjs"), dir, cache)).toBe(true);
        expect(isCommonJsFile(path.join(dir, "src", "a.mjs"), dir, cache)).toBe(false);
        expect(isCommonJsFile(path.join(dir, "src", "a.ts"), dir, cache)).toBe(false);
        expect(isCommonJsFile(path.join(dir, "src", "a.js"), dir, cache)).toBe(false);
        write("src/package.json", JSON.stringify({ type: "commonjs" }));
        expect(isCommonJsFile(path.join(dir, "src", "b.js"), dir, new Map())).toBe(true);
      });

      test("is not reported in a .js file of a project without \"type\"", () => {
        write("package.json", JSON.stringify({ name: "cjs-app" }));
        write("src/server.js", REQUIRE);
        expect(requiresReported("src/server.js")).toBe(false);
      });

      test("is not reported in a .js file of a project with \"type\": \"commonjs\" or no package.json", () => {
        write("package.json", JSON.stringify({ type: "commonjs" }));
        write("src/a.js", REQUIRE);
        expect(requiresReported("src/a.js")).toBe(false);
        fs.rmSync(path.join(dir, "package.json"));
        expect(requiresReported("src/a.js")).toBe(false);
      });

      test("is still reported in a .js file of an ES module project", () => {
        write("package.json", JSON.stringify({ type: "module" }));
        write("src/server.js", REQUIRE);
        expect(requiresReported("src/server.js")).toBe(true);
      });

      test("uses the nearest package.json: a CommonJS package inside an ES module project", () => {
        write("package.json", JSON.stringify({ type: "module" }));
        write("packages/legacy/package.json", JSON.stringify({ name: "legacy" }));
        write("packages/legacy/src/a.js", REQUIRE);
        write("src/b.js", REQUIRE);
        expect(requiresReported("packages/legacy/src/a.js")).toBe(false);
        expect(requiresReported("src/b.js")).toBe(true);
      });

      test("several files of one folder share one answer, and src/index.js keeps its allowance in an ES module project", () => {
        write("package.json", JSON.stringify({ type: "module" }));
        write("src/x.js", REQUIRE);
        write("src/y.js", REQUIRE);
        write("src/index.js", REQUIRE);
        expect(requiresReported("src/x.js")).toBe(true);
        expect(requiresReported("src/y.js")).toBe(true);
        expect(requiresReported("src/index.js")).toBe(false);
      });

      test("an unreadable package.json does not make the project an ES module", () => {
        write("package.json", "{ not json");
        write("src/a.js", REQUIRE);
        expect(requiresReported("src/a.js")).toBe(false);
      });

      test("is still reported in a .ts file, even in a project without \"type\"", () => {
        write("package.json", JSON.stringify({ name: "cjs-app" }));
        write("src/b.ts", REQUIRE);
        expect(requiresReported("src/b.ts")).toBe(true);
      });

      test("other deprecated APIs are still reported in a CommonJS file", () => {
        write("package.json", JSON.stringify({ name: "cjs-app" }));
        write("src/a.js", `const u = url.parse("x");\n${REQUIRE}`);
        const result = performDependencyAudit(dir);
        expect(result.deprecatedImports.some((d) => d.includes("Use new URL() constructor instead"))).toBe(true);
        expect(result.deprecatedImports.some((d) => d.includes("require"))).toBe(false);
      });
    });

    test("skips generated and declaration files", () => {
      write("src/types.d.ts", `declare const b = new Buffer(1);\n`);
      write("generated/x.ts", `fs.exists("a");\n`);
      expect(performDependencyAudit(dir).isClean).toBe(true);
    });

    test("does not flag v0.x dependencies as outdated", () => {
      write("package.json", JSON.stringify({ dependencies: { sharp: "^0.35.4" }, devDependencies: { ok: "^1.0.0" } }));
      const result = performDependencyAudit(dir);
      expect(result.outdatedPackages).toEqual([]);
      expect(result.reports).toEqual([]);
      expect(result.isClean).toBe(true);
    });

    test("flags duplicate versions in a lock file", () => {
      write("package.json", JSON.stringify({}));
      write(
        "yarn.lock",
        `left-pad@^1.0.0:\n  version "1.0.0"\n\nleft-pad@^2.0.0:\n  version "2.0.0"\n\nonce@^1.0.0:\n  version "1.0.0"\n`
      );
      const result = performDependencyAudit(dir);
      expect(result.duplicatePackages).toEqual(["left-pad (2 versions in lock file: 1.0.0, 2.0.0)"]);
    });
  });

  describe("DependencyGuard", () => {
    test("returns ok when nothing is wrong", async () => {
      write("src/a.ts", `export const a = 1;\n`);
      const result = await new DependencyGuard({ targetPath: dir }).execute();
      expect(result.status).toBe("ok");
      expect(result.issues).toEqual([]);
    });

    test("maps circular dependencies and deprecated APIs to warnings", async () => {
      write("src/a.ts", `import { b } from "./b";\nexport const a = b;\nconst u = url.parse("x");\n`);
      write("src/b.ts", `import { a } from "./a";\nexport const b = a;\n`);
      write("package.json", JSON.stringify({ dependencies: { old: "^0.1.0" } }));
      const result = await new DependencyGuard({ targetPath: dir }).execute();
      expect(result.status).toBe("warning");
      const severities = new Map(result.issues.map((i) => [i.message.split(" ")[0], i.severity]));
      expect(severities.get("Circular")).toBe("warning");
      expect(severities.get("Deprecated")).toBe("warning");
      expect(severities.has("Potentially")).toBe(false);
      expect(result.issues[0]?.code.startsWith("DEPENDENCY_")).toBe(true);
    });
  });
});
