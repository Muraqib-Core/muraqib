/**
 * Findings of the project guards (SecretGuard project scope, EnvDocsGuard) on a fixture project.
 * The expected lists are the ones the agent-v2 detectors these guards replaced produced for the same
 * fixture (checked identical for the fixture, this repository and examples/ before the detectors were
 * removed). `.muraqibignore` is applied the way `collectAuditResults` applies it.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { EnvDocsGuard } from "../../../src/core/env-docs-guard.js";
import { SecretGuard } from "../../../src/core/secret-guard.js";
import type { AuditIssue } from "../../../src/core/types.js";
import { filterIgnored } from "../../../src/utils/muraqib-ignore.js";
import { fakeSecret, makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

function findings(root: string, issues: readonly AuditIssue[]): string[] {
  return filterIgnored(root, issues, (issue) => issue.location?.file)
    .map((issue) => `${issue.location?.file ?? ""}:${issue.location?.line ?? ""}:${issue.code}`)
    .sort();
}

async function secretFindings(root: string): Promise<string[]> {
  return findings(root, (await SecretGuard.forProject({ projectRoot: root }).execute()).issues);
}

async function envFindings(root: string): Promise<string[]> {
  return findings(root, (await new EnvDocsGuard(root).execute()).issues);
}

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) removeProject(r);
});

function fixture(): string {
  const root = makeTmpProject();
  roots.push(root);
  writeProjectFile(root, ".muraqibignore", "src/skip/\n");
  writeProjectFile(root, ".env.example", "DOCUMENTED=1\n");
  writeProjectFile(root, "src/config.ts", `export const k: string = "${fakeSecret()}";\nexport const a = process.env.DOCUMENTED;\nexport const b = process.env.MISSING_ONE;\n`);
  writeProjectFile(root, "src/doc.ts", `/**\n * Example: password = "hunter2hunter2"\n */\n// old key: ${fakeSecret()}\nexport const x = 1;\n`);
  writeProjectFile(root, "src/cert.ts", 'export const rule = { source: "-----BEGIN CERTIFICATE-----", type: "certificate" };\n');
  writeProjectFile(root, "src/marked.ts", `export const k = "${fakeSecret()}"; // muraqib-ignore-secret\nexport const e = process.env.MARKED; // muraqib-ignore-env\n`);
  writeProjectFile(root, "src/skip/ignored.ts", `export const k = "${fakeSecret()}";\nexport const e = process.env.ONLY_IN_IGNORED;\n`);
  writeProjectFile(root, "src/destructure.ts", 'const { PORT, DB_URL: dbUrl, MODE = "dev" } = process.env;\nexport { PORT, dbUrl, MODE };\n');
  writeProjectFile(root, "tests/a.spec.ts", `export const k = "${fakeSecret()}";\nexport const e = process.env.IN_TESTS;\n`);
  return root;
}

describe("project guards on a fixture project", () => {
  test("secrets: reports the key and the key in a comment, and a test file's key as a warning, not the weak example, certificate, marked or ignored files", async () => {
    const root = fixture();
    vi.stubEnv("CI", "");
    const found = (await secretFindings(root)).filter((f) => !f.includes("SECRET_SUPPRESSED"));
    expect(found.map((f) => f.split(":").slice(0, 2).join(":"))).toEqual(["src/config.ts:1", "src/doc.ts:4", "tests/a.spec.ts:1"]);
    expect(found.every((f) => f.split(":")[2]?.startsWith("SECRET_"))).toBe(true);
    const issues = (await SecretGuard.forProject({ projectRoot: root }).execute()).issues;
    expect(issues.filter((issue) => issue.location?.file === "tests/a.spec.ts").map((issue) => issue.severity)).toEqual(["warning"]);
    expect(issues.filter((issue) => issue.location?.file === "src/config.ts").map((issue) => issue.severity)).toEqual(["critical"]);
    vi.unstubAllEnvs();
  });

  test("env: reports undocumented variables at their first read, not marked, ignored or test usages", async () => {
    expect(await envFindings(fixture())).toEqual([
      "src/config.ts:3:ENV_UNDOCUMENTED",
      "src/destructure.ts:1:ENV_UNDOCUMENTED",
      "src/destructure.ts:1:ENV_UNDOCUMENTED",
      "src/destructure.ts:1:ENV_UNDOCUMENTED",
    ]);
  });

  test("env without .env.example: one finding", async () => {
    const root = makeTmpProject();
    roots.push(root);
    writeProjectFile(root, "src/a.ts", "export const a = process.env.A_VAR;\n");
    expect(await envFindings(root)).toEqual([".env.example::ENV_EXAMPLE_MISSING"]);
  });
});
