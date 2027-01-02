import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runAuditForAgent } from "../../../src/agent/run-audit-for-agent.js";
import { parseArgs } from "../../../src/cli/args.js";
import { printHelp } from "../../../src/cli/help.js";
import { runCli } from "../../../src/cli/index.js";
import type { AuditIssue } from "../../../src/core/types.js";
import { collectAuditResults } from "../../../src/orchestrator/collect-results.js";
import { findCheckablePackages, findUncheckedPackages, type UncheckedPackages } from "../../../src/orchestrator/project-packages.js";

const OLD_NODE = { private: true, engines: { node: ">=14" } };
const OLD_NEXT = { dependencies: { react: "19.0.0", next: "14.0.1" } };
const EOL = "COMPATIBILITY_EOL_NODE";
const BASELINE = ".muraqib-baseline.json";

interface JsonReport {
  summary: { total: number };
  modules: Record<string, { issues: AuditIssue[] }>;
  uncheckedPackages?: UncheckedPackages;
  baselined?: { issues: number; resolved: number; pruned?: number };
}

describe("--workspaces", () => {
  let base: string;
  let project: string;
  let stderr: string;

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-workspaces-"));
    project = path.join(base, "project");
    fs.mkdirSync(project);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    fs.rmSync(base, { recursive: true, force: true });
  });

  function write(file: string, content: unknown): void {
    const target = path.join(project, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof content === "string" ? content : JSON.stringify(content));
  }

  async function run(...args: string[]): Promise<{ code: number; text: string }> {
    const output: string[] = [];
    const errors: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...parts: unknown[]) => void output.push(parts.join(" ")));
    vi.spyOn(console, "error").mockImplementation((...parts: unknown[]) => void errors.push(parts.join(" ")));
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => output.push(String(chunk)) > 0);
    const code = await runCli(args);
    vi.restoreAllMocks();
    stderr = errors.join("\n");
    return { code, text: output.join("\n") };
  }

  async function audit(modules: string, ...args: string[]): Promise<{ code: number; report: JsonReport; nested: string[] }> {
    const { code, text } = await run("audit", "-p", project, "--json", "--modules", modules, ...args);
    const report = JSON.parse(text.slice(text.indexOf("{"))) as JsonReport;
    const issues = Object.values(report.modules).flatMap((module) => module.issues);
    const nested = issues.flatMap(({ code: rule, location }) => (location?.file?.includes("/") === true ? [`${rule} ${location.file}`] : []));
    return { code, report, nested };
  }

  describe("which packages", () => {
    it("checks exactly the packages the notice names", () => {
      write("package.json", { workspaces: ["apps/*", "libs/a/b/*", "!libs/a/b/old"] });
      write("pnpm-workspace.yaml", "packages:\n  - 'pkg/x/y/*'\n");
      for (const dir of ["apps/web", "apps/docs", "libs/a/b/c", "libs/a/b/old", "pkg/x/y/z", "frontend", "hidden"]) write(`${dir}/package.json`, {});
      write(".muraqibignore", "hidden/\n");
      const checked = findCheckablePackages(project);
      expect(checked).toEqual(["apps/docs", "apps/web", "frontend", "libs/a/b/c", "pkg/x/y/z"]);
      expect(findUncheckedPackages(project, ["compatibility-guard"])?.packages).toEqual(checked);
      expect(findUncheckedPackages(project, ["compatibility-guard"], checked)).toBeUndefined();
      expect(findUncheckedPackages(project, ["compatibility-guard", "config-guard"], checked)).toBeUndefined();
      expect(findUncheckedPackages(project, ["compatibility-guard", "config-guard"], checked.slice(1))).toEqual({ packages: ["apps/docs"], modules: ["compatibility-guard", "config-guard"] });
    });

    it("finds none without a root package.json", () => {
      write("backend/package.json", {});
      expect(findCheckablePackages(project)).toEqual([]);
    });
  });

  it("finds a nested problem only with the option, and drops the notice", async () => {
    write("package.json", { private: true });
    write("web/package.json", OLD_NODE);
    const without = await audit("compatibility");
    expect([without.code, without.nested, without.report.uncheckedPackages]).toEqual([0, [], { packages: ["web"], modules: ["compatibility-guard"] }]);
    const with_ = await audit("compatibility", "--workspaces");
    expect([with_.code, with_.nested, with_.report.uncheckedPackages]).toEqual([1, [`${EOL} web/package.json`], undefined]);

    const both = await run("audit", "-p", project, "--no-interactive", "--modules", "compatibility,config", "--workspaces");
    expect(both.text).not.toContain("not checked by");
  });

  it("checks nested packages when the root package.json is broken, and a broken nested one does not stop the rest", async () => {
    write("package.json", "{ broken");
    write("a/package.json", "{ broken");
    write("b/package.json", OLD_NODE);
    expect((await audit("compatibility", "--workspaces")).nested).toEqual(["COMPATIBILITY_PACKAGE_JSON_INVALID a/package.json", `${EOL} b/package.json`]);
  });

  it.each([
    ["a single app", ["package.json"]],
    ["a split project", ["backend/package.json", "frontend/package.json"]],
    ["a folder without a package.json", []],
  ])("changes nothing in %s", async (_name, manifests) => {
    for (const file of manifests) write(file, OLD_NODE);
    const shape = async (...args: string[]): Promise<unknown> => {
      const { code, report } = await audit("compatibility,config", ...args);
      const issues = Object.entries(report.modules).map(([name, module]) => [name, module.issues]);
      return { code, summary: report.summary, issues, unchecked: report.uncheckedPackages };
    };
    expect(await shape("--workspaces")).toEqual(await shape());
  });

  describe("links", () => {
    beforeEach(() => {
      fs.mkdirSync(path.join(base, "outside"));
      fs.writeFileSync(path.join(base, "outside/package.json"), JSON.stringify(OLD_NODE));
      write("package.json", { workspaces: ["packages/*"] });
      write("packages/real/package.json", OLD_NODE);
    });

    const linkFolder = (): void => fs.symlinkSync(path.join(base, "outside"), path.join(project, "packages/linked"), "junction");
    const linkFile = (target: string) => (): void => {
      fs.mkdirSync(path.join(project, "packages/linked"));
      fs.symlinkSync(target, path.join(project, "packages/linked/package.json"));
    };

    it.each([
      ["a folder linked outside the project", linkFolder],
      ["a package.json linked outside the project", linkFile("../../../outside/package.json")],
      ["a package.json that is a broken link", linkFile("nowhere.json")],
    ])("does not read %s, and still names it", async (_name, link) => {
      link();
      const { nested, report } = await audit("compatibility", "--workspaces");
      expect(nested).toEqual([`${EOL} packages/real/package.json`]);
      expect(report.uncheckedPackages).toEqual({ packages: ["packages/linked"], modules: ["compatibility-guard"] });
      const both = await audit("compatibility,config", "--workspaces");
      expect(both.report.uncheckedPackages).toEqual({ packages: ["packages/linked"], modules: ["compatibility-guard", "config-guard"] });
      const text = (await run("audit", "-p", project, "--no-interactive", "--modules", "compatibility,config", "--workspaces")).text;
      expect(text).toContain("ℹ️ 1 package not checked by compatibility-guard, config-guard (linked outside the project, or a broken link): packages/linked\n");
      expect(text).not.toContain("use --workspaces");
    });

    it("checks a package linked from inside the project", async () => {
      write("src/libs/deep/shared/package.json", OLD_NODE);
      fs.symlinkSync(path.join(project, "src/libs/deep/shared"), path.join(project, "packages/shared"), "junction");
      const { nested, report } = await audit("compatibility", "--workspaces");
      expect(nested).toEqual([`${EOL} packages/real/package.json`, `${EOL} packages/shared/package.json`]);
      expect(report.uncheckedPackages).toBeUndefined();
    });
  });

  it("reports a nested problem once when the scan layer runs too", async () => {
    // Nothing listens there: the OSV lookup fails at once, and the compatibility rules of the scan layer still run.
    vi.stubEnv("OSV_API_URL", "http://127.0.0.1:9/v1/query");
    write("package.json", { ...OLD_NEXT, workspaces: ["web"] });
    write("web/package.json", OLD_NEXT);
    const { results } = await collectAuditResults({ projectRoot: project, modules: ["compatibility-guard"], scan: true, workspaces: true });
    const places = results.flatMap(({ module, issues }) => issues.filter((issue) => issue.code === "compat-react-next").map((issue) => `${module} ${issue.location?.file}`));
    // The root finding is in both modules with or without the option.
    expect(places).toEqual(["compatibility-guard package.json", "compatibility-guard web/package.json", "scan package.json"]);
  });

  describe("with a baseline", () => {
    beforeEach(async () => {
      write("package.json", OLD_NODE);
      write("web/package.json", OLD_NODE);
      expect((await audit("compatibility", "--workspaces", "--update-baseline")).code).toBe(0);
    });

    const entries = (): string[] => (JSON.parse(fs.readFileSync(path.join(project, BASELINE), "utf8")) as { entries: { file: string }[] }).entries.map((entry) => entry.file);

    it("accepts the nested findings in a run with the option", async () => {
      const { code, report } = await audit("compatibility", "--workspaces", "--baseline", BASELINE);
      expect([code, report.baselined]).toMatchObject([0, { issues: 2, resolved: 0 }]);
    });

    it("counts them as no longer occurring without the option, and leaves the file alone", async () => {
      const { code, report } = await audit("compatibility", "--baseline", BASELINE);
      expect([code, report.baselined]).toMatchObject([0, { issues: 1, resolved: 1 }]);
      expect(entries()).toEqual(["", "web/package.json"]);
    });

    it("removes them with --prune without the option, so they are new in the next run with it", async () => {
      const { code, report } = await audit("compatibility", "--baseline", BASELINE, "--prune");
      expect([code, report.baselined]).toMatchObject([0, { issues: 1, resolved: 1, pruned: 1 }]);
      expect(entries()).toEqual([""]);
      const next = await audit("compatibility", "--workspaces", "--baseline", BASELINE);
      expect([next.code, next.nested]).toEqual([1, [`${EOL} web/package.json`]]);
    });
  });

  it("respects .muraqibignore, and --no-ignore disregards it", async () => {
    write("package.json", {});
    write("web/package.json", OLD_NODE);
    write("old/package.json", OLD_NODE);
    write(".muraqibignore", "old/\n");
    expect((await audit("compatibility", "--workspaces")).nested).toEqual([`${EOL} web/package.json`]);
    expect((await audit("compatibility", "--workspaces", "--no-ignore")).nested).toEqual([`${EOL} old/package.json`, `${EOL} web/package.json`]);
  });

  it.each([
    ["--modules config", ["--modules", "config"]],
    ["--skip-modules compatibility-guard", ["--modules", "config,compatibility", "--skip-modules", "compatibility-guard"]],
  ])("does not run compatibility-guard in nested packages when %s leaves it out", async (_name, filter) => {
    write("package.json", {});
    write("web/package.json", OLD_NODE);
    const { text } = await run("audit", "-p", project, "--json", ...filter, "--workspaces");
    const report = JSON.parse(text.slice(text.indexOf("{"))) as JsonReport;
    expect(Object.keys(report.modules)).toEqual(["config-guard"]);
    expect(text).not.toContain(EOL);
    expect(report.uncheckedPackages).toBeUndefined();
  });

  it("is off by default, in --help, and works for the agent", async () => {
    expect(parseArgs(["audit"]).workspaces).toBeUndefined();
    expect(parseArgs(["audit", "--workspaces"]).workspaces).toBe(true);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    printHelp();
    expect(String(log.mock.calls[0]?.[0])).toContain("--workspaces ");
    log.mockRestore();

    write("package.json", {});
    write("web/package.json", OLD_NODE);
    const agent = { projectRoot: project, modules: ["compatibility"] };
    expect((await runAuditForAgent(agent)).verdict).toBe("pass");
    expect((await runAuditForAgent({ ...agent, workspaces: true })).verdict).toBe("fail");
    expect((await run("agent", "-p", project, "--modules", "compatibility", "--workspaces")).code).toBe(1);
  });

  it("exits 2 next to a workflow-runner flag instead of being ignored", async () => {
    expect((await run("--skip-env", "--workspaces")).code).toBe(2);
    expect(stderr).toContain("--workspaces does not apply to the workflow runner");
  });
});
