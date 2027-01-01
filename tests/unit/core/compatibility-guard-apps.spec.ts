import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CompatibilityGuard } from "../../../src/core/compatibility-guard.js";
import type { AuditResult } from "../../../src/core/types.js";
import { fingerprintIssue } from "../../../src/orchestrator/baseline.js";
import { CompatibilityEngine } from "../../../src/scan/scanners/compatibility/compatibility-engine.js";

const OLD_FETCH = { dependencies: { "node-fetch": "^3.0.0" } };
const OLD_NEXT = { dependencies: { react: "19.0.0", next: "14.0.1" } };

describe("CompatibilityGuard on projects with nested apps", () => {
  let project: string;

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-compat-apps-"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(project, { recursive: true, force: true });
  });

  /** Writes the package.json of an app; a string is written as is. */
  function writeApp(app: string, manifest: unknown): void {
    fs.mkdirSync(path.join(project, app), { recursive: true });
    fs.writeFileSync(path.join(project, app, "package.json"), typeof manifest === "string" ? manifest : JSON.stringify(manifest));
  }

  const audit = (): Promise<AuditResult> => new CompatibilityGuard(project).run();
  const found = (result: AuditResult): Array<[string, string | undefined]> => result.issues.map((issue) => [issue.code, issue.location?.file]);

  it("checks every app when the root has no package.json", async () => {
    writeApp("backend", OLD_FETCH);
    writeApp("frontend", OLD_NEXT);
    writeApp("apps/web", { peerDependencies: { react: "^18.0.0" }, devDependencies: { react: "17.0.0" } });
    const result = await audit();
    expect(found(result)).toEqual([
      ["COMPATIBILITY_PEER_CONFLICT", "apps/web/package.json"],
      ["COMPATIBILITY_DEPRECATED_PACKAGE", "backend/package.json"],
      ["compat-react-next", "frontend/package.json"],
    ]);
    expect(result.status).toBe("issues");
    expect(result.message).toBe("❌ 3 compatibility issues found");
  });

  it("keeps the warning status when nested apps only have warnings", async () => {
    writeApp("backend", OLD_FETCH);
    expect((await audit()).status).toBe("warning");
  });

  it("is ok when every app is clean, and when there is no app", async () => {
    expect((await audit()).status).toBe("ok");
    writeApp("backend", { dependencies: {} });
    writeApp("frontend", { dependencies: {} });
    const result = await audit();
    expect(result.status).toBe("ok");
    expect(result.issues).toEqual([]);
  });

  it.each([
    ["valid", {}, []],
    ["broken", "{ broken", [["COMPATIBILITY_PACKAGE_JSON_INVALID", undefined]]],
  ])("checks only the root when it has a %s package.json", async (_name, manifest, expected) => {
    writeApp(".", manifest);
    writeApp("backend", OLD_FETCH);
    writeApp("frontend", OLD_NEXT);
    expect(found(await audit())).toEqual(expected);
  });

  it("keeps the location and baseline fingerprint of root findings", async () => {
    // Recorded before nested apps were supported: a change here makes accepted findings reappear as new.
    writeApp(".", { dependencies: { ...OLD_FETCH.dependencies, ...OLD_NEXT.dependencies }, peerDependencies: { react: "^18.0.0" } });
    const result = await audit();
    expect(result.issues.map((issue) => [issue.code, issue.location, fingerprintIssue(project, result.module, issue)])).toEqual([
      ["COMPATIBILITY_DEPRECATED_PACKAGE", undefined, "02263a3329dba180"],
      ["COMPATIBILITY_PEER_CONFLICT", undefined, "e4361e34231dc493"],
      ["compat-react-next", { file: "package.json" }, "560d6cdbaa850e3c"],
    ]);
  });

  it("gives the same problem in two apps two fingerprints", async () => {
    writeApp("backend", OLD_FETCH);
    writeApp("frontend", OLD_FETCH);
    const result = await audit();
    expect(result.issues).toHaveLength(2);
    expect(new Set(result.issues.map((issue) => fingerprintIssue(project, result.module, issue))).size).toBe(2);
  });

  it.each(["{ broken", "[]", "null"])("still checks the other apps when one package.json is %s", async (content) => {
    writeApp("backend", content);
    writeApp("frontend", OLD_NEXT);
    expect(found(await audit())).toEqual([
      ["COMPATIBILITY_PACKAGE_JSON_INVALID", "backend/package.json"],
      ["compat-react-next", "frontend/package.json"],
    ]);
  });

  it("still checks the other apps when the cross-package scan crashes on one", async () => {
    writeApp("backend", {});
    writeApp("frontend", OLD_NEXT);
    vi.spyOn(CompatibilityEngine.prototype, "scan").mockRejectedValueOnce(new Error("boom"));
    expect(found(await audit())).toEqual([
      ["COMPATIBILITY_SCAN_FAILED", "backend/package.json"],
      ["compat-react-next", "frontend/package.json"],
    ]);
  });

  it("checks the root and the nested packages it is given, and keeps the root fingerprints", async () => {
    writeApp(".", OLD_FETCH);
    writeApp("apps/web", OLD_NEXT);
    writeApp("broken", "{ broken");
    writeApp("tools", OLD_FETCH);
    const result = await new CompatibilityGuard(project, undefined, ["apps/web", "broken"]).run();
    expect(found(result)).toEqual([
      ["COMPATIBILITY_DEPRECATED_PACKAGE", undefined],
      ["compat-react-next", "apps/web/package.json"],
      ["COMPATIBILITY_PACKAGE_JSON_INVALID", "broken/package.json"],
    ]);
    const [rootIssue] = result.issues;
    expect(rootIssue && fingerprintIssue(project, result.module, rootIssue)).toBe("02263a3329dba180");
  });
});
