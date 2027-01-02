import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runAuditForAgent } from "../../../src/agent/run-audit-for-agent.js";
import { runCli } from "../../../src/cli/index.js";
import { findProjectApps, findUncheckedPackages, formatProjectApps, formatUncheckedPackages } from "../../../src/orchestrator/project-packages.js";
import { workspaceMembers } from "../../../src/shared/workspaces.js";

const MODULES = ["compatibility-guard", "config-guard", "secret-guard"];

describe("packages the settings checks did not look at", () => {
  let base: string;
  let project: string;

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-unchecked-"));
    project = path.join(base, "project");
    fs.mkdirSync(project);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(base, { recursive: true, force: true });
  });

  function write(file: string, content: unknown): void {
    const target = path.join(project, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof content === "string" ? content : JSON.stringify(content));
  }
  const packages = (): string[] | undefined => findUncheckedPackages(project, MODULES)?.packages;

  it("says nothing for a single app, a split project and a folder without a package.json", () => {
    expect(packages()).toBeUndefined();
    write("backend/package.json", {});
    write("frontend/package.json", {});
    expect(packages()).toBeUndefined();
    fs.rmSync(path.join(project, "backend"), { recursive: true });
    fs.rmSync(path.join(project, "frontend"), { recursive: true });
    write("package.json", {});
    write("node_modules/x/package.json", {});
    write("examples/demo/package.json", {});
    expect(packages()).toBeUndefined();
  });

  it("lists nested apps and declared workspaces once, also deep ones and ones called docs", () => {
    write("package.json", { workspaces: ["apps/*", "libs/a/b/*"] });
    write("apps/web/package.json", {});
    write("apps/docs/package.json", {});
    write("libs/a/b/c/package.json", {});
    write("tools/package.json", {});
    expect(packages()).toEqual(["apps/docs", "apps/web", "libs/a/b/c", "tools"]);
  });

  it("reads pnpm workspaces and their exclusions, and leaves out what .muraqibignore hides", () => {
    write("package.json", {});
    write("pnpm-workspace.yaml", "packages:\n  - 'pkg/x/y/*'\n  - '!pkg/x/y/old'\n");
    for (const name of ["new", "old", "hidden"]) write(`pkg/x/y/${name}/package.json`, {});
    write(".muraqibignore", "pkg/x/y/hidden/\n");
    expect(packages()).toEqual(["pkg/x/y/new"]);
  });

  it("names only the modules that ran", () => {
    write("package.json", {});
    write("web/package.json", {});
    expect(findUncheckedPackages(project, ["secret-guard"])).toBeUndefined();
    expect(findUncheckedPackages(project, ["config-guard"])).toEqual({ packages: ["web"], modules: ["config-guard"] });
  });

  it("never searches outside the project for workspaces", () => {
    fs.mkdirSync(path.join(base, "other"));
    fs.writeFileSync(path.join(base, "other/package.json"), "{}");
    write("web/package.json", {});
    write("package.json", { workspaces: ["../*", "/**", `${base}/*`, "C:/x/*", "web/../../*", "!/etc", "./web"] });
    expect(workspaceMembers(project)).toEqual(["web"]);
  });

  it("formats one package, a few and many", () => {
    const line = (...names: string[]): string | undefined => formatUncheckedPackages({ packages: names, modules: ["compatibility-guard", "config-guard"] });
    expect(formatUncheckedPackages(undefined)).toBeUndefined();
    expect(line("web")).toBe("ℹ️ 1 package not checked by compatibility-guard, config-guard (use --workspaces): web");
    expect(line("a", "b")).toBe("ℹ️ 2 packages not checked by compatibility-guard, config-guard (use --workspaces): a, b");
    expect(line("a", "b", "c", "d", "e")).toBe("ℹ️ 5 packages not checked by compatibility-guard, config-guard (use --workspaces): a, b, c and 2 more");
    expect(formatUncheckedPackages({ packages: ["web"], modules: ["config-guard"] }, true)).toBe("ℹ️ 1 package not checked by config-guard (linked outside the project, or a broken link): web");
  });

  it("finds the apps of a split project only, without the ignored ones", () => {
    expect(findProjectApps(project)).toBeUndefined();
    for (const app of ["frontend", "backend", "apps/web", "old"]) write(`${app}/package.json`, {});
    write(".muraqibignore", "old/\n");
    expect(findProjectApps(project)).toEqual(["apps/web", "backend", "frontend"]);
    write("package.json", {});
    expect(findProjectApps(project)).toBeUndefined();
  });

  it("formats the apps line", () => {
    expect(formatProjectApps(undefined)).toBeUndefined();
    expect(formatProjectApps(["backend", "frontend"])).toBe("Apps found: backend, frontend");
    expect(formatProjectApps(["a", "b", "c", "d", "e", "f", "g"])).toBe("Apps found: a, b, c, d, e, f and 1 more");
  });

  describe("in the reports", () => {
    const run = async (...args: string[]): Promise<{ code: number; text: string }> => {
      const output: string[] = [];
      vi.spyOn(console, "log").mockImplementation((...parts: unknown[]) => void output.push(parts.join(" ")));
      vi.spyOn(process.stdout, "write").mockImplementation((chunk) => output.push(String(chunk)) > 0);
      const code = await runCli(["audit", "-p", project, "--no-interactive", "--modules", "config,compatibility", ...args]);
      vi.restoreAllMocks();
      return { code, text: output.join("\n") };
    };
    const summary = (text: string): unknown => (JSON.parse(text.slice(text.indexOf("{"))) as { summary: unknown }).summary;

    it("names the apps and locates every finding from the project root", async () => {
      write(".gitignore", "node_modules\n");
      for (const app of ["backend", "front&end"]) write(`${app}/package.json`, { private: true, engines: { node: "14" } });
      expect((await run()).text).toContain("📦 Apps found: backend, front&end\n");
      expect((await run("--format", "html")).text).toContain("<p>Apps found: backend, front&amp;end</p>");
      expect((await runAuditForAgent({ projectRoot: project, modules: ["config"] })).apps).toEqual(["backend", "front&end"]);
      const { text } = await run("--json");
      const report = JSON.parse(text.slice(text.indexOf("{"))) as { apps: unknown; modules: Record<string, { issues: { location?: { file: string } }[] }> };
      expect(report.apps).toEqual(["backend", "front&end"]);
      const files = Object.values(report.modules).flatMap((module) => module.issues.map((issue) => issue.location?.file));
      expect([...new Set(files)].sort()).toEqual(["backend/package.json", "front&end/package.json"]);
    });

    it("adds no apps line for a single app", async () => {
      write("package.json", { private: true });
      expect((await run()).text).not.toContain("Apps found");
      expect((await run("--json")).text).not.toContain('"apps"');
    });

    it("adds the line and the JSON field, and changes no finding and no exit code", async () => {
      write("package.json", { workspaces: ["web"] });
      write("web/package.json", { private: true });
      const before = await run("--json");
      expect(before.text).toContain('"uncheckedPackages"');
      expect((await run()).text).toContain("ℹ️ 1 package not checked by compatibility-guard, config-guard (use --workspaces): web");
      const agent = await runAuditForAgent({ projectRoot: project, modules: ["config"] });
      expect(agent.uncheckedPackages).toEqual({ packages: ["web"], modules: ["config-guard"] });

      fs.rmSync(path.join(project, "web"), { recursive: true });
      const single = await run("--json");
      expect(single.text).not.toContain("uncheckedPackages");
      expect((await run()).text).not.toContain("not checked");
      expect(before.code).toBe(single.code);
      expect(summary(before.text)).toEqual(summary(single.text));
    });
  });
});
