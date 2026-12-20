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
const awsKey = (): string => ["AKIA", "Q3Z7XK2M9", "PLR4TVB"].join("");
const pem = (): string => ["-----BEGIN RSA PRIVATE ", "KEY-----\nMIIEowIBAAKCAQEA1234567890abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLM\n-----END RSA PRIVATE ", "KEY-----"].join("");
const jwt = (): string => ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk"].join(".");

describe("non-production paths", () => {
  test("a strong match is reported as a warning, tagged non-production", async () => {
    const issues = await scan(project({ "src/a.test.ts": `export const k = "${fakeSecret()}";\n`, "test/b.ts": `export const k = "${fakeSecret()}";\n` }));
    expect(issues).toHaveLength(2);
    expect(issues.every((i) => i.severity === "warning" && i.tags.includes("non-production"))).toBe(true);
  });

  test("files under e2e/ and seed paths count as test context: a warning, tagged non-production", async () => {
    const issues = await scan(project({
      "e2e/login.ts": `export const k = "${fakeSecret()}";\n`,
      "prisma/seed.ts": `export const k = "${fakeSecret()}";\n`,
      "db/seeders/users.ts": `export const k = "${fakeSecret()}";\n`,
      "tests/e2e-app.e2e-spec.ts": `export const k = "${fakeSecret()}";\n`,
    }));
    expect(issues).toHaveLength(4);
    expect(issues.every((i) => i.severity === "warning" && i.tags.includes("non-production"))).toBe(true);
  });

  test("a weak match in e2e/ or a seed file is skipped, in src/ it is not", async () => {
    expect(await scan(project({ "e2e/a.ts": "export const password = 'x9QvT3kLm8Rz2Wp';\n", "prisma/seed.ts": "export const password = 'x9QvT3kLm8Rz2Wp';\n" }))).toEqual([]);
    expect(where(await scan(project({ "src/a.ts": "export const password = 'x9QvT3kLm8Rz2Wp';\n" })))).toEqual(["src/a.ts:1:SECRET_PASSWORD:warning"]);
  });

  test("a weak match in a sample/ app or a top-level integration/ folder is skipped, src/integration/ is not", async () => {
    const line = "export const password = 'x9QvT3kLm8Rz2Wp';\n";
    expect(await scan(project({ "sample/05-sql/app.module.ts": line, "integration/typeorm/app.module.ts": line }))).toEqual([]);
    expect(where(await scan(project({ "src/integration/db.ts": line })))).toEqual(["src/integration/db.ts:1:SECRET_PASSWORD:warning"]);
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

  test("a bearer token closed by a quote or a backtick is reported as a warning; prose is not", async () => {
    const token = ["abcDEF123456", "ghiJKL789012"].join("");
    const issues = await scan(
      project({
        "src/quoted.ts": `export const headers = { Authorization: "Bearer ${token}" };\nexport const other = \`Bearer ${token}Z9\`;\n`,
        "src/prose.ts": `export const a = "Missing Bearer token";\nexport const b = "Expected Bearer token";\n`,
      })
    );
    expect(where(issues)).toEqual(["src/quoted.ts:1:SECRET_BEARER_TOKEN:warning", "src/quoted.ts:2:SECRET_BEARER_TOKEN:warning"]);
  });

  test("a bearer token on its own is still reported", async () => {
    const issues = await scan(project({ "src/http.ts": `export const header = "Authorization: Bearer ${jwt()}";\n` }));
    expect(issues.length).toBeGreaterThan(0);
  });
});

describe("secret-named assignments", () => {
  const random = (): string => ["Zk3nQ8vT1xLp", "R7bW5mYc2HdE", "9sUaJf4GoN6iVt0q"].join("");

  test("production code: one warning per secret, never critical", async () => {
    const issues = await scan(project({ "src/config.ts": `export const config = {\n  apiKey: "${random()}",\n  secret: "${random()}Z",\n};\n` }));
    expect(where(issues)).toEqual(["src/config.ts:2:SECRET_API_KEY:warning", "src/config.ts:3:SECRET_API_KEY:warning"]);
  });

  test("a value that is also a known token format is one critical issue, not two", async () => {
    const issues = await scan(project({ "src/pay.ts": `export const apiKey = "sk_live_${"aB3".repeat(8)}";\n` }));
    expect(where(issues)).toEqual(["src/pay.ts:1:SECRET_API_KEY:critical"]);
  });

  test("tests and comments: an advisory match is skipped", async () => {
    const issues = await scan(project({ "src/a.test.ts": `export const apiKey = "${random()}";\n`, "src/b.ts": `// apiKey: "${random()}"\n` }));
    expect(issues).toEqual([]);
  });

  test("environment reads and placeholders are not reported", async () => {
    const issues = await scan(project({ "src/c.ts": `export const a = { apiKey: process.env.API_KEY, secret: "your-secret-key-here-0123456789abcdef", token: "" };\n` }));
    expect(issues).toEqual([]);
  });
});

describe("PEM headers without key material", () => {
  const header = (): string => ["-----BEGIN RSA PRIVATE ", "KEY-----"].join("");
  const footer = (): string => ["-----END RSA PRIVATE ", "KEY-----"].join("");
  const body = (): string => ["MIIEowIBAAKCAQEA1234567890abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLM", "NOPQRSTUVWXYZ0123456789+/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO", "PQRSTUVWXYZ0123456789+/abcdef=="].join("\n");
  const privateKeys = (issues: readonly AuditIssue[]): AuditIssue[] => issues.filter((i) => i.code === "SECRET_PRIVATE_KEY");

  test("not reported: a header with no body", async () => {
    expect(privateKeys(await scan(project({ "src/a.ts": `export const marker = "${header()}";\n` })))).toEqual([]);
  });

  test("not reported: header, an interpolation and the footer in a template literal (a key built at run time)", async () => {
    const source = `export const toPem = (key: string): string => \`${header()}\n\${key}\n${footer()}\`;\n`;
    expect(privateKeys(await scan(project({ "src/pem.ts": source, "src/pem.test.ts": source })))).toEqual([]);
  });

  test("not reported: a header in a comment or doc string without a body", async () => {
    const source = `/**\n * Keys start with ${header()}\n * and end with ${footer()}.\n */\nexport const a = 1;\n// ${header()}\nexport const b = 2;\n`;
    expect(privateKeys(await scan(project({ "src/a.ts": source })))).toEqual([]);
  });

  test("reported as critical: a full multi-line key in src/", async () => {
    const found = where(privateKeys(await scan(project({ "src/key.ts": `export const key = \`${header()}\n${body()}\n${footer()}\`;\n` }))));
    expect(found).toEqual(["src/key.ts:1:SECRET_PRIVATE_KEY:critical"]);
  });

  test("reported as warning: the same key in a test path", async () => {
    const found = where(privateKeys(await scan(project({ "src/key.test.ts": `export const key = \`${header()}\n${body()}\n${footer()}\`;\n` }))));
    expect(found).toEqual(["src/key.test.ts:1:SECRET_PRIVATE_KEY:warning"]);
  });

  test("reported: a one-line key with escaped \\n and a long body", async () => {
    const oneLine = [header(), ...body().split("\n"), footer()].join("\\n");
    const issues = privateKeys(await scan(project({ "src/escaped.ts": `export const key = "${oneLine}";\n` })));
    expect(issues.map((i) => i.severity)).toEqual(["critical"]);
  });

  test("the minimum run is 40 characters: a 39-character line is not key material, a 40-character one is", async () => {
    const run = (n: number): string => "A".repeat(n);
    expect(privateKeys(await scan(project({ "src/a.ts": `export const k = \`${header()}\n${run(39)}\n${footer()}\`;\n` })))).toEqual([]);
    expect(privateKeys(await scan(project({ "src/b.ts": `export const k = \`${header()}\n${run(40)}\n${footer()}\`;\n` })))).toHaveLength(1);
  });
});
