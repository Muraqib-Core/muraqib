import { afterEach, describe, expect, test } from "vitest";
import { SecretGuard } from "../../../src/core/secret-guard.js";
import type { AuditIssue } from "../../../src/core/types.js";
import { fakeSecret, makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

const roots: string[] = [];
const project = (files: Record<string, string>): string => {
  const root = makeTmpProject();
  roots.push(root);
  for (const [name, content] of Object.entries(files)) writeProjectFile(root, name, content);
  return root;
};
afterEach(() => {
  for (const r of roots.splice(0)) removeProject(r);
});

async function scan(root: string): Promise<AuditIssue[]> {
  return (await SecretGuard.forProject({ projectRoot: root, includeTests: true }).execute()).issues;
}
const where = (issues: readonly AuditIssue[]): string[] => issues.map((i) => `${i.location?.file}:${i.location?.line}:${i.code}:${i.severity}`);

// Built from pieces so this file never contains a literal that looks like a credential.
const awsKey = (): string => ["AKIA", "IOSFODNN7", "EXAMPLE"].join("");
const pem = (): string => ["-----BEGIN RSA PRIVATE ", "KEY-----\nMIIEowIBAAKCAQEA1234567890abcdefghij\n-----END RSA PRIVATE ", "KEY-----"].join("");
const jwt = (): string => ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk"].join(".");

describe("non-production paths", () => {
  test("a strong match is reported as a warning, tagged non-production", async () => {
    const issues = await scan(project({ "src/a.test.ts": `export const k = "${fakeSecret()}";\n`, "test/b.ts": `export const k = "${fakeSecret()}";\n` }));
    expect(issues).toHaveLength(2);
    expect(issues.every((i) => i.severity === "warning" && i.tags.includes("non-production"))).toBe(true);
  });

  test("a weak match is skipped", async () => {
    expect(await scan(project({ "src/a.test.ts": "export const password = 'hunter2hunter2';\n", "bench/b.ts": "export const password = 'x9QvT3kLm8Rz2Wp';\n" }))).toEqual([]);
  });

  test("the same strong and weak matches in production code keep their severities", async () => {
    const found = where(await scan(project({ "src/a.ts": `export const k = "${fakeSecret()}";\n`, "src/b.ts": "export const password = \"x9QvT3kLm8Rz2Wp\";\n" })));
    expect(found).toEqual([expect.stringMatching(/^src\/a\.ts:1:SECRET_\w+:critical$/), "src/b.ts:1:SECRET_PASSWORD:warning"]);
  });
});

describe("false-positive shapes from real projects", () => {
  test("test titles and fixtures: describe('Bearer ...'), password: 'test', a sample JWT in a bench file", async () => {
    const issues = await scan(
      project({
        "src/middleware/bearer-auth/index.test.ts": "describe('Bearer Auth Middleware', () => {\n  it('works', () => {})\n})\n",
        "src/user.test.ts": "export const user = { password: 'test', confirmPassword: 'test' };\n",
        "packages/bench/helper.ts": `const JWT_DATA = Array.from({ length: 2 }, () => "${jwt()}");\n`,
      }),
    );
    expect(issues).toEqual([]);
  });

  test("production code: a Bearer title followed by more words is prose", async () => {
    expect(await scan(project({ "src/middleware.ts": "export const title = 'Bearer Auth Middleware';\nexport const hint = `Bearer token missing in header`;\n" }))).toEqual([]);
  });

  test("production code: an error message with `password:` and a quote on a later line (`.includes('...')`, `stdout: '...'`)", async () => {
    const issues = await scan(
      project({
        "source/npm.js": "const needsOtp = (error) => error.stdout?.includes('One-time password:') // Yarn berry\n  || error.stderr?.includes('code');\n",
        "src/prompt.ts": "export const failure = makeError({stdout: 'One-time password:'}, task, 'x');\n",
      }),
    );
    expect(issues).toEqual([]);
  });

  test("a password whose quoted value has spaces is a sentence, not a credential", async () => {
    expect(await scan(project({ "src/messages.ts": 'export const msg = { password: "must be at least eight characters" };\n' }))).toEqual([]);
  });
});

describe("real shapes are still reported in production code", () => {
  test("a real-looking password without spaces", async () => {
    expect(where(await scan(project({ "src/config.ts": 'export const password = "x9QvT3kLm8Rz2Wp";\n' })))).toEqual(["src/config.ts:1:SECRET_PASSWORD:warning"]);
  });

  test("an AWS-style access key", async () => {
    const issues = await scan(project({ "src/aws.ts": `export const accessKeyId = "${awsKey()}";\n` }));
    expect(issues.some((i) => i.severity === "critical" && i.location?.file === "src/aws.ts")).toBe(true);
  });

  test("a PEM private key", async () => {
    const issues = await scan(project({ "src/key.ts": `export const key = \`${pem()}\`;\n` }));
    expect(issues.some((i) => i.severity === "critical" && i.location?.file === "src/key.ts")).toBe(true);
  });

  test("a bearer token on its own is still reported", async () => {
    const issues = await scan(project({ "src/http.ts": `export const header = "Authorization: Bearer ${jwt()}";\n` }));
    expect(issues.length).toBeGreaterThan(0);
  });
});
