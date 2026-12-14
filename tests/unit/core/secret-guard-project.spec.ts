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

  test("a line with muraqib-ignore-secret is skipped", async () => {
    const root = project();
    writeProjectFile(root, "src/a.ts", `export const k = "${fakeSecret()}"; // muraqib-ignore-secret\n`);
    expect(await scan(root)).toEqual([]);
  });

  test("only .ts and .js are scanned by default, and tests are skipped", async () => {
    const root = project();
    writeProjectFile(root, "notes.md", `key: ${fakeSecret()}\n`);
    writeProjectFile(root, "tests/a.spec.ts", `export const k = "${fakeSecret()}";\n`);
    expect(await scan(root)).toEqual([]);
    expect(await scan(root, { includeTests: true })).toHaveLength(1);
    expect(await scan(root, { extensions: ["md"] })).toHaveLength(1);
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
