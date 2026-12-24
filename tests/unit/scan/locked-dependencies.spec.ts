import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

vi.mock("../../../src/scan/scanners/dependency/osv-client.js", () => ({
  queryOsv: vi.fn(),
  queryOsvBatch: vi.fn(),
}));

import { queryOsv, queryOsvBatch } from "../../../src/scan/scanners/dependency/osv-client.js";
import { OsvScanner } from "../../../src/scan/scanners/dependency/osv-engine.js";
import { resolveLockedDependencies } from "../../../src/scan/scanners/dependency/locked-dependencies.js";

const PNPM = `---
lockfileVersion: '9.0'
importers:
  .:
    configDependencies: {}
---
lockfileVersion: '9.0'
importers:
  .:
    devDependencies:
      tool:
        specifier: ^1.0.0
        version: 1.5.0
  server:
    dependencies:
      a:
        specifier: ^1.0.0
        version: 1.4.0(peer@2.0.0)
      shared:
        specifier: workspace:*
        version: link:../packages/shared
      renamed:
        specifier: npm:real@^3.0.0
        version: real@3.1.0
packages:
  a@1.4.0: {}
snapshots:
  tool@1.5.0: {}
  a@1.4.0(peer@2.0.0):
    dependencies:
      deep: 0.1.0
  deep@0.1.0: {}
  real@3.1.0: {}
`;

describe("resolveLockedDependencies", () => {
  let dir = "";

  const write = (file: string, content: string | object): void => {
    const full = path.join(dir, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, typeof content === "string" ? content : JSON.stringify(content));
  };
  const ids = (sub = "."): string[] =>
    resolveLockedDependencies(path.join(dir, sub)).packages.map((p) => `${p.name}@${p.version}`).sort();

  const pnpmWorkspace = (): void => {
    write("package.json", { devDependencies: { tool: "^1.0.0" } });
    write("pnpm-workspace.yaml", "packages:\n  - server\n");
    write("server/package.json", { dependencies: { a: "^1.0.0", shared: "workspace:*", renamed: "npm:real@^3.0.0" } });
    write("pnpm-lock.yaml", PNPM);
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-locked-"));
    fs.mkdirSync(path.join(dir, ".git"));
    vi.mocked(queryOsv).mockReset();
    vi.mocked(queryOsvBatch).mockReset();
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("pnpm root: locked versions of every workspace, transitive ones included", () => {
    pnpmWorkspace();
    expect(ids()).toEqual(["a@1.4.0", "deep@0.1.0", "real@3.1.0", "tool@1.5.0"]);
  });

  test("pnpm member: reads the root lockfile and keeps to its own tree", () => {
    pnpmWorkspace();
    expect(ids("server")).toEqual(["a@1.4.0", "deep@0.1.0", "real@3.1.0"]);
  });

  test("npm: hoisted and nested copies, workspace member from the root lockfile", () => {
    write("package.json", { workspaces: ["pkgs/*"] });
    write("pkgs/web/package.json", { dependencies: { a: "^1.0.0" } });
    write("package-lock.json", {
      lockfileVersion: 3,
      packages: {
        "": { workspaces: ["pkgs/*"] },
        "pkgs/web": { dependencies: { a: "^1.0.0" } },
        "node_modules/web": { resolved: "pkgs/web", link: true },
        "node_modules/a": { version: "1.2.0", dependencies: { b: "^2.0.0" } },
        "node_modules/b": { version: "1.0.0" },
        "node_modules/a/node_modules/b": { version: "2.0.0" },
      },
    });
    expect(ids()).toEqual(["a@1.2.0", "b@2.0.0"]);
    expect(ids("pkgs/web")).toEqual(["a@1.2.0", "b@2.0.0"]);
  });

  test("npm lockfileVersion 1", () => {
    write("package.json", { dependencies: { a: "^1.0.0" } });
    write("package-lock.json", { lockfileVersion: 1, dependencies: { a: { version: "1.2.0", dependencies: { b: { version: "2.0.0" } } } } });
    expect(ids()).toEqual(["a@1.2.0", "b@2.0.0"]);
  });

  test.each([
    ["classic", '# yarn lockfile v1\n\n"a@^1.0.0":\n  version "1.2.0"\n  dependencies:\n    b "~2.0.0"\n\nb@~2.0.0:\n  version "2.0.1"\n'],
    ["berry", '__metadata:\n  version: 8\n\n"a@npm:^1.0.0":\n  version: 1.2.0\n  dependencies:\n    b: ~2.0.0\n\n"b@npm:~2.0.0":\n  version: 2.0.1\n'],
  ])("yarn %s", (_format, lock) => {
    write("package.json", { dependencies: { a: "^1.0.0" } });
    write("yarn.lock", lock);
    expect(ids()).toEqual(["a@1.2.0", "b@2.0.1"]);
  });

  test("without a lockfile: node_modules of a parent, exact declarations, and no guessing", () => {
    write("package.json", { workspaces: ["server"] });
    write("server/package.json", { dependencies: { hoisted: "^1.0.0", exact: "2.0.0", ranged: "^3.0.0" } });
    write("node_modules/hoisted/package.json", { version: "1.9.0" });
    const result = resolveLockedDependencies(dir);
    expect(result.packages.map((p) => `${p.name}@${p.version}`).sort()).toEqual(["exact@2.0.0", "hoisted@1.9.0"]);
    expect(result.unresolved.map((d) => d.name)).toEqual(["ranged"]);
  });

  test("ignores the lockfile of an ancestor that does not list the project", () => {
    write("package-lock.json", { packages: { "node_modules/a": { version: "1.0.0" } } });
    write("other/package.json", { dependencies: { a: "^1.0.0" } });
    expect(resolveLockedDependencies(path.join(dir, "other")).lockfile).toBeUndefined();
  });

  test("a broken lockfile resolves nothing instead of guessing", () => {
    write("package.json", { dependencies: { a: "^1.0.0" } });
    write("package-lock.json", "{ nope");
    expect(resolveLockedDependencies(dir).unresolved).toHaveLength(1);
  });

  test("a workspace member is scanned from the root lockfile, not from its declared ranges", async () => {
    pnpmWorkspace();
    vi.mocked(queryOsvBatch).mockImplementation(async (packages) => ({
      status: "success",
      vulnerable: packages.map((p) => p.name === "deep"),
    }));
    vi.mocked(queryOsv).mockImplementation(async (name) => ({
      status: "success",
      data: name === "deep" ? { vulns: [{ id: "GHSA-x" }] } : {},
    }));
    const result = await new OsvScanner().scan({ projectPath: path.join(dir, "server"), files: [] });
    expect(result.status).toBe("success");
    expect(result.findings.map((f) => [f.key, f.location?.file, f.dependencyProblem?.dependencyType])).toEqual([
      ["deep@0.1.0", "../pnpm-lock.yaml", "transitive"],
    ]);
    expect(queryOsv).not.toHaveBeenCalledWith("a", "1.0.0");
  });

  test("a member dependency the lockfile cannot settle is reported as skipped", async () => {
    pnpmWorkspace();
    write("server/package.json", { dependencies: { absent: "^9.0.0" } });
    vi.mocked(queryOsvBatch).mockImplementation(async (packages) => ({ status: "success", vulnerable: packages.map(() => false) }));
    vi.mocked(queryOsv).mockResolvedValue({ status: "success", data: {} });
    const result = await new OsvScanner().scan({ projectPath: path.join(dir, "server"), files: [] });
    expect(queryOsv).not.toHaveBeenCalledWith("absent", expect.anything());
    expect(result.diagnostics?.[0]).toContain("Skipped absent");
  });

  test("without a lockfile the workspace members' declarations are checked from the root", async () => {
    write("package.json", { workspaces: ["server"] });
    write("server/package.json", { dependencies: { a: "1.2.3" } });
    vi.mocked(queryOsv).mockResolvedValue({ status: "success", data: {} });
    await new OsvScanner().scan({ projectPath: dir, files: [] });
    expect(queryOsv).toHaveBeenCalledWith("a", "1.2.3");
  });
});
