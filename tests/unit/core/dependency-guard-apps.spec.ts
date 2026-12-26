import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DependencyGuard } from "../../../src/core/dependency-guard.js";
import type { AuditResult } from "../../../src/core/types.js";
import { fingerprintIssue } from "../../../src/orchestrator/baseline.js";

/** A package-lock.json that locks `name` at every given version. */
function npmLock(name: string, ...versions: string[]): string {
  const packages = Object.fromEntries(versions.map((version, i) => [i === 0 ? `node_modules/${name}` : `node_modules/p${i}/node_modules/${name}`, { version }]));
  return JSON.stringify({ lockfileVersion: 3, packages });
}

const YARN_LOCK = 'ms@^1.0.0:\n  version "1.0.0"\n\nms@^2.0.0:\n  version "2.0.0"\n';
const PNPM_LOCK = "lockfileVersion: '9.0'\npackages:\n  ms@1.0.0:\n    resolution: {integrity: a}\n  ms@2.0.0:\n    resolution: {integrity: b}\n";

describe("DependencyGuard on projects with nested apps", () => {
  let base: string;
  let project: string;

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-dep-apps-"));
    project = path.join(base, "project");
    fs.mkdirSync(project);
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  function write(file: string, content: string): void {
    const target = path.join(project, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }

  const audit = (): Promise<AuditResult> => new DependencyGuard({ targetPath: project }).run();
  const files = (result: AuditResult): Array<string | undefined> => result.issues.map((issue) => issue.location?.file);

  it("reads the npm, yarn and pnpm lock file of every app", async () => {
    for (const app of ["apps/web", "backend", "frontend"]) write(`${app}/package.json`, "{}");
    write("apps/web/pnpm-lock.yaml", PNPM_LOCK);
    write("backend/package-lock.json", npmLock("ms", "1.0.0", "2.0.0"));
    write("frontend/yarn.lock", YARN_LOCK);
    const result = await audit();
    expect(files(result)).toEqual(["apps/web/pnpm-lock.yaml", "backend/package-lock.json", "frontend/yarn.lock"]);
    expect(result.issues.every((issue) => issue.code === "DEPENDENCY_DUPLICATE_PACKAGE" && issue.severity === "info")).toBe(true);
    expect(result.status).toBe("ok");
  });

  it("does not compare versions across apps", async () => {
    write("backend/package.json", "{}");
    write("backend/package-lock.json", npmLock("react", "17.0.0"));
    write("frontend/package.json", "{}");
    write("frontend/package-lock.json", npmLock("react", "18.0.0"));
    expect((await audit()).issues).toEqual([]);
  });

  it("reads the root lock file once for the apps that have none", async () => {
    write("pnpm-lock.yaml", PNPM_LOCK);
    write("backend/package.json", "{}");
    write("frontend/package.json", "{}");
    expect(files(await audit())).toEqual(["pnpm-lock.yaml"]);
  });

  it("ignores the root lock file when every app has its own, and when there is no app", async () => {
    write("package-lock.json", npmLock("ms", "1.0.0", "2.0.0"));
    expect((await audit()).issues).toEqual([]);
    write("backend/package.json", "{}");
    write("backend/package-lock.json", npmLock("ms", "1.0.0"));
    expect((await audit()).issues).toEqual([]);
  });

  it("still reads the other apps when one lock file is broken", async () => {
    write("backend/package.json", "{}");
    write("backend/package-lock.json", "{ broken");
    write("frontend/package.json", "{}");
    write("frontend/package-lock.json", npmLock("ms", "1.0.0", "2.0.0"));
    expect(files(await audit())).toEqual(["frontend/package-lock.json"]);
  });

  it.skipIf(process.platform === "win32")("does not read a nested lock file that links outside the project", async () => {
    const outside = path.join(base, "outside.json");
    fs.writeFileSync(outside, npmLock("ms", "1.0.0", "2.0.0"));
    write("backend/package.json", "{}");
    fs.symlinkSync(outside, path.join(project, "backend/package-lock.json"));
    expect((await audit()).issues).toEqual([]);
  });

  it("checks only the root when it has a package.json, with the same fingerprint as before", async () => {
    write("package.json", "{}");
    write("package-lock.json", npmLock("ms", "1.0.0", "2.0.0"));
    write("backend/package.json", "{}");
    write("backend/package-lock.json", npmLock("qs", "1.0.0", "2.0.0"));
    const result = await audit();
    expect(files(result)).toEqual(["package-lock.json"]);
    // Recorded before nested apps were supported: a change here makes accepted findings reappear as new.
    expect(result.issues.map((issue) => fingerprintIssue(project, result.module, issue))).toEqual(["f5d5aaac30291ae2"]);
  });

  it("gives the same duplicate in two apps two fingerprints", async () => {
    for (const app of ["backend", "frontend"]) {
      write(`${app}/package.json`, "{}");
      write(`${app}/package-lock.json`, npmLock("ms", "1.0.0", "2.0.0"));
    }
    const result = await audit();
    expect(result.issues).toHaveLength(2);
    expect(new Set(result.issues.map((issue) => fingerprintIssue(project, result.module, issue))).size).toBe(2);
  });

  it("reports circular imports and deprecated APIs once", async () => {
    write("backend/package.json", "{}");
    write("frontend/package.json", "{}");
    write("backend/src/a.ts", 'import { b } from "./b.js";\nexport const a = b;\nconst u = url.parse("x");\n');
    write("backend/src/b.ts", 'import { a } from "./a.js";\nexport const b = a;\n');
    const result = await audit();
    expect(result.issues.map((issue) => issue.code).sort()).toEqual(["DEPENDENCY_CIRCULAR", "DEPENDENCY_DEPRECATED_API"]);
  });
});
