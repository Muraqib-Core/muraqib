import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

const h = vi.hoisted(() => ({ select: vi.fn(), out: [] as string[] }));

vi.mock("@clack/prompts", () => ({
  select: h.select,
  note: (body: string, title: string) => h.out.push(title, body),
  cancel: (message: string) => h.out.push(message),
  isCancel: () => false,
  spinner: () => ({ start: () => undefined, stop: (message: string) => h.out.push(message) }),
}));

import { runResolveWorkflow } from "../../../src/scan/cli/resolve-workflow.js";
import { runScanAudit } from "../../../src/scan/bridge.js";
import { createProjectContext } from "../../../src/scan/core/context/project-context.js";

interface OsvQuery {
  package: { name: string };
  version: string;
}

const ADVISORY = { id: "GHSA-test", affected: [{ ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "2.0.0" }] }] }] };
const named = (prefix: string) => (query: OsvQuery): boolean => query.package.name.startsWith(prefix);
const hasAdvisory = (query: OsvQuery): boolean => named("bad")(query) || named("flaky")(query);

/** An OSV stand-in on 127.0.0.1: `bad*` is vulnerable, a detail query for `flaky*` gets HTTP 503, `slow*` no answer. */
describe.each([true, false])("resolve when OSV does not answer for everything (terminal: %s)", (terminal) => {
  let project: string;
  let server: http.Server;
  const stdinIsTTY = process.stdin.isTTY;

  beforeEach(async () => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-resolve-osv-"));
    fs.mkdirSync(path.join(project, ".git"));
    h.out.length = 0;
    h.select.mockReset().mockResolvedValue("no");
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void h.out.push(args.join(" ")));
    vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`exit:${code}`);
    }) as never);
    process.stdin.isTTY = terminal;
    process.exitCode = undefined;
    server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += String(chunk)));
      req.on("end", () => {
        const sent = JSON.parse(body) as OsvQuery & { queries?: OsvQuery[] };
        if (sent.queries) {
          res.writeHead(200).end(JSON.stringify({ results: sent.queries.map((query) => (hasAdvisory(query) ? { vulns: [{ id: ADVISORY.id }] } : {})) }));
          return;
        }
        if (named("slow")(sent)) return;
        res.writeHead(named("flaky")(sent) ? 503 : 200).end(JSON.stringify(named("bad")(sent) ? { vulns: [ADVISORY] } : {}));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    vi.stubEnv("OSV_API_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/query`);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    server.closeAllConnections();
    server.close();
    fs.rmSync(project, { recursive: true, force: true });
    process.exitCode = undefined;
    process.stdin.isTTY = stdinIsTTY;
  });

  function app(folder: string, dependencies: Record<string, string>, locked = false): void {
    fs.mkdirSync(path.join(project, folder), { recursive: true });
    fs.writeFileSync(path.join(project, folder, "package.json"), JSON.stringify({ dependencies }));
    if (!locked) return;
    const packages = Object.fromEntries(Object.entries(dependencies).map(([name, version]) => [`node_modules/${name}`, { version }]));
    fs.writeFileSync(path.join(project, folder, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: { "": { dependencies }, ...packages } }));
  }

  /** Nothing listens on the port any more: the connection is refused, as it is offline or behind a blocking firewall. */
  const goOffline = (): Promise<void> => new Promise((resolve) => server.close(() => resolve()));

  /** Runs the command and returns what it printed and the exit code a shell would see. */
  async function resolveProject(): Promise<{ output: string; exitCode: number }> {
    let exitCode: number | undefined;
    try {
      await runResolveWorkflow(createProjectContext(project));
    } catch (error) {
      const exit = /^exit:(\d+)$/.exec(error instanceof Error ? error.message : "");
      if (!exit) throw error;
      exitCode = Number(exit[1]);
    }
    return { output: h.out.join("\n"), exitCode: exitCode ?? Number(process.exitCode ?? 0) };
  }

  test.each([true, false])("offline (lock file: %s): says nothing was checked and why, and exits 3 like audit --osv", async (locked) => {
    app(".", { bad: "1.0.0" }, locked);
    await goOffline();
    const { output, exitCode } = await resolveProject();
    expect(output).toContain("could not be checked");
    expect(output).toMatch(/Network error connecting to OSV API: .*ECONNREFUSED/);
    expect(output).not.toMatch(/clean|No resolvable/i);
    expect(exitCode).toBe(3);
    expect((await runScanAudit(project)).report.exitCode).toBe(exitCode);
  });

  test("a timeout is a failed lookup too", async () => {
    vi.stubEnv("OSV_TIMEOUT", "50");
    app(".", { slow: "1.0.0" });
    const { output, exitCode } = await resolveProject();
    expect(output).toContain("OSV query timed out for slow@1.0.0");
    expect(output).not.toMatch(/clean/i);
    expect(exitCode).toBe(3);
  });

  test("a long list of failed packages is shortened when nothing was checked", async () => {
    app(".", Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`flaky-${index}`, "1.0.0"])));
    const { output, exitCode } = await resolveProject();
    expect(output).toContain("flaky-4@1.0.0");
    expect(output).not.toContain("flaky-5@1.0.0");
    expect(output).toContain("and 3 more");
    expect(exitCode).toBe(3);
  });

  test.each([true, false])("a partial failure (lock file: %s) shows the plan and names every package not checked", async (locked) => {
    app(".", { bad: "1.0.0", good: "1.0.0", "flaky-a": "1.0.0", "flaky-b": "1.0.0" }, locked);
    const { output, exitCode } = await resolveProject();
    expect(output).toContain("bad 1.0.0 → 2.0.0");
    expect(output).toMatch(/flaky-a@1\.0\.0: .*HTTP status 503/);
    expect(output).toMatch(/flaky-b@1\.0\.0: .*HTTP status 503/);
    expect(output).not.toMatch(/clean/i);
    expect(exitCode).toBe(0);
    expect(h.select).toHaveBeenCalledTimes(terminal ? 1 : 0);
  });

  test("a partial failure without a plan does not say clean", async () => {
    app(".", { good: "1.0.0", flaky: "1.0.0" });
    const { output, exitCode } = await resolveProject();
    expect(output).toContain("flaky@1.0.0");
    expect(output).toContain("No resolvable dependency problems in the packages that were checked.");
    expect(output).not.toMatch(/clean/i);
    expect(exitCode).toBe(0);
  });

  test("a clean result needs every lookup to succeed", async () => {
    app(".", { good: "1.0.0" }, true);
    const { output, exitCode } = await resolveProject();
    expect(output).toContain("Clean Dependencies");
    expect(output).not.toContain("could not be checked");
    expect(exitCode).toBe(0);
  });

  test("a vulnerable package that no plan can change is not clean", async () => {
    app(".", { good: "1.0.0" }, true);
    const lockfile = path.join(project, "package-lock.json");
    fs.writeFileSync(lockfile, fs.readFileSync(lockfile, "utf8").replace('"node_modules/good"', '"node_modules/bad-deep":{"version":"1.0.0"},"node_modules/good"'));
    const { output, exitCode } = await resolveProject();
    expect(output).toContain("1 vulnerable package(s) found");
    expect(output).not.toMatch(/clean/i);
    expect(exitCode).toBe(0);
  });

  test("a folder without any package.json is still an error", async () => {
    await expect(resolveProject()).rejects.toThrow("No package.json found");
  });

  describe("in a split project", () => {
    test("offline: names every app and exits 3", async () => {
      app("backend", { bad: "1.0.0" }, true);
      app("web", { good: "1.0.0" }, true);
      await goOffline();
      const { output, exitCode } = await resolveProject();
      expect(output).toMatch(/backend\/package\.json.*ECONNREFUSED/);
      expect(output).toMatch(/web\/package\.json.*ECONNREFUSED/);
      expect(output).not.toMatch(/clean/i);
      expect(exitCode).toBe(3);
    });

    test("one app fails: still names the vulnerable app, and exits 3", async () => {
      app("backend", { bad: "1.0.0" });
      app("web", { flaky: "1.0.0" });
      const { output, exitCode } = await resolveProject();
      expect(output).toContain("muraqib -p backend resolve");
      expect(output).toMatch(/web\/package\.json/);
      expect(output).toContain("flaky@1.0.0");
      expect(output).not.toMatch(/clean/i);
      expect(exitCode).toBe(3);
      expect((await runScanAudit(project)).report.exitCode).toBe(exitCode);
    });

    test("one app is partly checked: names the package and does not say clean", async () => {
      app("backend", { good: "1.0.0" });
      app("web", { good: "1.0.0", flaky: "1.0.0" });
      const { output, exitCode } = await resolveProject();
      expect(output).toMatch(/web\/package\.json/);
      expect(output).toContain("flaky@1.0.0");
      expect(output).not.toMatch(/clean/i);
      expect(exitCode).toBe(0);
    });

    test("every lookup succeeded and nothing is vulnerable: clean", async () => {
      app("backend", { good: "1.0.0" });
      app("web", { good: "1.0.0" });
      const { output, exitCode } = await resolveProject();
      expect(output).toContain("Clean Dependencies");
      expect(exitCode).toBe(0);
    });
  });
});
