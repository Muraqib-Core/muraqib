/**
 * Parity between the v1 guards (SecretGuard project scope, EnvDocsGuard) and the agent-v2 detectors
 * they replace: for the same project both must report the same findings (file, line, code).
 * `.muraqibignore` is applied to the guards the way `collectAuditResults` applies it.
 */
import { resolve } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { detectUndocumentedEnv } from "../../../src/agent-v2/detectors/env.js";
import { detectHardcodedSecrets } from "../../../src/agent-v2/detectors/secrets.js";
import { EnvDocsGuard } from "../../../src/core/env-docs-guard.js";
import { SecretGuard } from "../../../src/core/secret-guard.js";
import type { AuditIssue } from "../../../src/core/types.js";
import { filterIgnored } from "../../../src/utils/muraqib-ignore.js";
import { fakeSecret, makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

const REPO_ROOT = resolve(__dirname, "../../..");
const LONG_TIMEOUT = 120_000;

type Finding = string;

function key(file: string | undefined, line: number | undefined, code: string): Finding {
  return `${file ?? ""}:${line ?? ""}:${code}`;
}

function sorted(findings: readonly Finding[]): Finding[] {
  return [...findings].sort();
}

function guardFindings(root: string, issues: readonly AuditIssue[]): Finding[] {
  return sorted(filterIgnored(root, issues, (issue) => issue.location?.file).map((issue) => key(issue.location?.file, issue.location?.line, issue.code)));
}

async function secretParity(root: string): Promise<{ old: Finding[]; guard: Finding[] }> {
  const old = sorted(detectHardcodedSecrets(root).map((issue) => key(issue.file, issue.line, issue.code)));
  const guard = guardFindings(root, (await SecretGuard.forProject({ projectRoot: root }).execute()).issues);
  return { old, guard };
}

async function envParity(root: string): Promise<{ old: Finding[]; guard: Finding[] }> {
  const old = sorted(detectUndocumentedEnv(root).map((issue) => key(issue.file, issue.line, issue.code)));
  const guard = guardFindings(root, (await new EnvDocsGuard(root).execute()).issues);
  return { old, guard };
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

describe("detector parity on a fixture project", () => {
  test("secrets: same findings as the agent-v2 detector", async () => {
    const { old, guard } = await secretParity(fixture());
    expect(old.length).toBeGreaterThan(0);
    expect(guard).toEqual(old);
  });

  test("env: same findings as the agent-v2 detector", async () => {
    const { old, guard } = await envParity(fixture());
    expect(old.length).toBeGreaterThan(0);
    expect(guard).toEqual(old);
  });

  test("env without .env.example: same single finding", async () => {
    const root = makeTmpProject();
    roots.push(root);
    writeProjectFile(root, "src/a.ts", "export const a = process.env.A_VAR;\n");
    const { old, guard } = await envParity(root);
    expect(old).toHaveLength(1);
    expect(guard).toEqual(old);
  });
});

describe("detector parity on real projects", () => {
  test("this repository", async () => {
    const secrets = await secretParity(REPO_ROOT);
    expect(secrets.guard).toEqual(secrets.old);
    const env = await envParity(REPO_ROOT);
    expect(env.guard).toEqual(env.old);
  }, LONG_TIMEOUT);

  test("examples/", async () => {
    const root = resolve(REPO_ROOT, "examples");
    const secrets = await secretParity(root);
    expect(secrets.guard).toEqual(secrets.old);
    const env = await envParity(root);
    expect(env.guard).toEqual(env.old);
  }, LONG_TIMEOUT);
});
