import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { collectAuditResults } from "../../../src/orchestrator/collect-results.js";
import { runScanAudit, type ScanAuditOutcome } from "../../../src/scan/bridge.js";
import { moduleRunStatus } from "../../../src/cli/module-status.js";

interface OsvQuery {
  package: { name: string };
  version: string;
}

const ADVISORY = { id: "GHSA-test", affected: [{ ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "2.0.0" }] }] }] };
const vulnerable = (query: OsvQuery): boolean => query.package.name.startsWith("bad");
const lock = (packages: Record<string, unknown>): unknown => ({ lockfileVersion: 3, packages });

describe("scan layer in a project whose root has no package.json", () => {
  let project: string;
  let server: http.Server;

  beforeEach(async () => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), "muraqib-nested-scan-"));
    fs.mkdirSync(path.join(project, ".git"));
    server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += String(chunk)));
      req.on("end", () => {
        const sent = JSON.parse(body) as OsvQuery & { queries?: OsvQuery[] };
        const answer = sent.queries
          ? { results: sent.queries.map((query) => (vulnerable(query) ? { vulns: [{ id: ADVISORY.id }] } : {})) }
          : vulnerable(sent) ? { vulns: [ADVISORY] } : {};
        res.writeHead(200).end(JSON.stringify(answer));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    vi.stubEnv("OSV_API_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/query`);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    server.close();
    fs.rmSync(project, { recursive: true, force: true });
  });

  function write(file: string, content: unknown): void {
    const target = path.join(project, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof content === "string" ? content : JSON.stringify(content));
  }
  const places = ({ result }: ScanAuditOutcome): string[] => result.issues.map((issue) => `${issue.code} ${issue.location?.file}`).sort();

  it("checks the dependencies of every app at its own path", async () => {
    write("backend/package.json", { dependencies: { bad: "1.0.0" } });
    write("backend/package-lock.json", lock({ "": { dependencies: { bad: "1.0.0" } }, "node_modules/bad": { version: "1.0.0" }, "node_modules/bad-deep": { version: "1.1.0" } }));
    write("apps/web/package.json", { dependencies: { bad: "1.0.0", good: "1.0.0" } });
    const outcome = await runScanAudit(project);
    expect(places(outcome)).toEqual(["osv-bad apps/web/package.json", "osv-bad backend/package.json", "osv-bad-deep@1.1.0 backend/package-lock.json"]);
    expect(outcome.report.exitCode).toBe(1);
    expect(outcome.report.scannerCoverage.filter((entry) => entry.scanner === "osv").map((entry) => entry.scannedInputs)).toEqual([["apps/web/package.json"], ["backend/package.json"]]);
  });

  it("reports a workspace of an app once, through the lock file of that app", async () => {
    write("backend/package.json", { workspaces: ["api"] });
    write("backend/api/package.json", { dependencies: { bad: "1.0.0" } });
    write("backend/package-lock.json", lock({ "": { workspaces: ["api"] }, "backend/api": { dependencies: { bad: "1.0.0" } }, "node_modules/bad": { version: "1.0.0" } }));
    expect(places(await runScanAudit(project))).toEqual(["osv-bad@1.0.0 backend/package-lock.json"]);
  });

  it("reports an indirect dependency in a shared lock file once, at the lock file", async () => {
    write("pnpm-workspace.yaml", "packages:\n  - 'a'\n  - 'b'\n");
    for (const app of ["a", "b"]) write(`${app}/package.json`, { dependencies: { good: "1.0.0" } });
    const importer = "    dependencies:\n      good:\n        specifier: 1.0.0\n        version: 1.0.0\n";
    write("pnpm-lock.yaml", `lockfileVersion: '9.0'\nimporters:\n  a:\n${importer}  b:\n${importer}packages:\n  good@1.0.0: {}\n  bad@1.0.0: {}\nsnapshots:\n  good@1.0.0:\n    dependencies:\n      bad: 1.0.0\n  bad@1.0.0: {}\n`);
    expect(places(await runScanAudit(project))).toEqual(["osv-bad@1.0.0 pnpm-lock.yaml"]);
  });

  it("reports a compatibility rule once when compatibility-guard ran too", async () => {
    write("web/package.json", { dependencies: { react: "19.0.0", next: "14.0.0" } });
    expect(places(await runScanAudit(project))).toEqual(["compat-react-next web/package.json"]);
    const count = async (modules: string[]): Promise<number> => {
      const { results } = await collectAuditResults({ projectRoot: project, modules, scan: true });
      return results.flatMap((result) => result.issues).filter((issue) => issue.code === "compat-react-next").length;
    };
    expect(await count(["compatibility-guard"])).toBe(1);
    expect(await count(["config-guard"])).toBe(1);

    fs.renameSync(path.join(project, "web/package.json"), path.join(project, "package.json"));
    expect(await count(["compatibility-guard"])).toBe(2);
  });

  it("says which app could not be scanned and still scans the others", async () => {
    write("backend/package.json", "{ broken");
    write("web/package.json", { dependencies: { bad: "1.0.0" } });
    const outcome = await runScanAudit(project);
    expect(places(outcome)).toEqual(["osv-bad web/package.json", "scanner-compat-failed backend/package.json", "scanner-osv-failed backend/package.json"]);
    expect(outcome.report.exitCode).toBe(3);
    expect(moduleRunStatus(outcome.result).detail).toBe("scanner failed: osv, compatibility");
  });

  it("scans only the root when it has a package.json, and nothing without any", async () => {
    expect((await runScanAudit(project)).result.issues).toEqual([]);
    write("package.json", { dependencies: { bad: "1.0.0" } });
    write("web/package.json", { dependencies: { "bad-too": "1.0.0" } });
    const outcome = await runScanAudit(project);
    expect(places(outcome)).toEqual(["osv-bad package.json"]);
    expect(outcome.report.scannerCoverage.every((entry) => entry.scannedInputs.length === 0)).toBe(true);
  });
});
