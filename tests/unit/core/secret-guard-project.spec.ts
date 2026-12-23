import { afterEach, describe, expect, test } from "vitest";
import { SecretGuard } from "../../../src/core/secret-guard.js";
import type { AuditIssue } from "../../../src/core/types.js";
import { fakeSecret, makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

const roots: string[] = [];
const project = (): string => {
  const root = makeTmpProject();
  roots.push(root);
  return root;
};
afterEach(() => {
  for (const r of roots.splice(0)) removeProject(r);
});

async function scan(root: string, options: { extensions?: readonly string[]; includeTests?: boolean; ignoredTypes?: readonly string[] } = {}): Promise<AuditIssue[]> {
  const result = await SecretGuard.forProject({ projectRoot: root, ...options }).execute();
  return result.issues;
}

describe("SecretGuard project scope", () => {
  test("reports file, line and severity and never copies the secret value", async () => {
    const root = project();
    const secret = fakeSecret();
    writeProjectFile(root, "src/config.ts", `export const k: string = "${secret}";\n`);
    const issues = await scan(root);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ module: "secret-guard", severity: "critical", location: { file: "src/config.ts", line: 1 } });
    expect(issues[0]?.code.startsWith("SECRET_")).toBe(true);
    const json = JSON.stringify(issues);
    expect(json).not.toContain(secret);
    expect(json).not.toContain(secret.slice(0, 15));
  });

  test("a clean project yields no issues and an ok result", async () => {
    const root = project();
    writeProjectFile(root, "src/a.ts", "export const a = 1;\n");
    const result = await SecretGuard.forProject({ projectRoot: root }).execute();
    expect(result.issues).toEqual([]);
    expect(result.status).toBe("ok");
  });

  test("a weak password example in a doc comment is not reported, a real key in a comment still is", async () => {
    const root = project();
    writeProjectFile(root, "src/a.ts", `/**\n * Example: password = "hunter2hunter2"\n */\nexport const a = 1;\n// old key: ${fakeSecret()}\n`);
    expect((await scan(root)).map((issue) => issue.location?.line)).toEqual([5]);
  });

  test("a certificate header in a pattern table is not a secret", async () => {
    const root = project();
    writeProjectFile(root, "src/a.ts", 'export const rule = { source: "-----BEGIN CERTIFICATE-----", type: "certificate" };\n');
    expect(await scan(root)).toEqual([]);
  });

  test("a line with muraqib-ignore-secret is only listed as suppressed outside CI", async () => {
    const root = project();
    writeProjectFile(root, "src/a.ts", `export const k = "${fakeSecret()}"; // muraqib-ignore-secret\n`);
    const issues = (await SecretGuard.forProject({ projectRoot: root, ci: false }).execute()).issues;
    expect(issues.map((i) => `${i.code}:${i.severity}:${i.location?.file}:${i.location?.line}`)).toEqual(["SECRET_SUPPRESSED:info:src/a.ts:1"]);
    expect(JSON.stringify(issues)).not.toContain(fakeSecret().slice(0, 15));
  });

  test("every text file is scanned by default, and `extensions` narrows the scan", async () => {
    const root = project();
    writeProjectFile(root, "notes.md", `key: ${fakeSecret()}\n`);
    writeProjectFile(root, "src/a.ts", `export const k = "${fakeSecret()}";\n`);
    expect(await scan(root)).toHaveLength(2);
    expect(await scan(root, { extensions: ["md"] })).toHaveLength(1);
  });

  test("tests are scanned by default, as warnings, and left out with includeTests: false", async () => {
    const root = project();
    writeProjectFile(root, "tests/a.spec.ts", `export const k = "${fakeSecret()}";\n`);
    writeProjectFile(root, "packages/x/tests/b.ts", `export const k = "${fakeSecret()}Z";\n`);
    writeProjectFile(root, "src/c.spec.ts", `export const k = "${fakeSecret()}Y";\n`);
    writeProjectFile(root, "src/d.test.ts", `export const k = "${fakeSecret()}X";\n`);
    const issues = await scan(root);
    expect(issues.map((i) => `${i.location?.file}:${i.severity}`)).toEqual([
      "packages/x/tests/b.ts:warning",
      "src/c.spec.ts:warning",
      "src/d.test.ts:warning",
      "tests/a.spec.ts:warning",
    ]);
    expect(await scan(root, { includeTests: false })).toEqual([]);
  });

  test("ignoredTypes can be overridden", async () => {
    const root = project();
    writeProjectFile(root, "src/a.ts", 'export const rule = { source: "-----BEGIN CERTIFICATE-----", type: "certificate" };\n');
    expect((await scan(root, { ignoredTypes: [] })).length).toBeGreaterThan(0);
  });

  test("issues are sorted by file then line", async () => {
    const root = project();
    writeProjectFile(root, "src/b.ts", `export const k = "${fakeSecret()}";\n`);
    writeProjectFile(root, "src/a.ts", `\nexport const k = "${fakeSecret()}";\n`);
    expect((await scan(root)).map((issue) => `${issue.location?.file}:${issue.location?.line}`)).toEqual(["src/a.ts:2", "src/b.ts:1"]);
  });
});
