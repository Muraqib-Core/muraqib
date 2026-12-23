import { afterEach, describe, expect, test, vi } from "vitest";
import { findSecrets } from "../../../src/core/secret-detector.js";
import { SecretGuard } from "../../../src/core/secret-guard.js";
import { isCiEnvironment } from "../../../src/core/secret-suppression.js";
import { collectAuditResults } from "../../../src/orchestrator/collect-results.js";
import type { AuditIssue } from "../../../src/core/types.js";
import { SecretsToEnvFixer } from "../../../src/agent-v2/fix/fixers/secrets-to-env.js";
import type { AgentIssue } from "../../../src/agent/types.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

const roots: string[] = [];
const project = (files: Record<string, string>): string => {
  const root = makeTmpProject();
  roots.push(root);
  for (const [name, content] of Object.entries(files)) writeProjectFile(root, name, content);
  return root;
};
afterEach(() => {
  vi.unstubAllEnvs();
  for (const r of roots.splice(0)) removeProject(r);
});

// Assembled at run time so that no secret-looking literal sits in this file.
const STRIPE = ["sk", "live", "4Hq9ZtW2mVbN7cXsLp3RdKfA"].join("_");
const GITHUB = ["ghp", "aB3dE6gH9jK2mN5pQ8sT1vW4yZ7cF0xL3nR6"].join("_");
const PASSWORD = ["Xk9!mQ2#", "vL7pR4wT"].join("");

const scan = async (files: Record<string, string>): Promise<AuditIssue[]> =>
  (await SecretGuard.forProject({ projectRoot: project(files), ci: false }).execute()).issues;
const summary = (issues: readonly AuditIssue[]): string[] => issues.map((i) => `${i.location?.file}:${i.location?.line}:${i.code}:${i.severity}`);

describe("secrets outside plain source are found", () => {
  test.each([
    ["a typed TypeScript constant", "src/a.ts", `const dbPassword: string = "${PASSWORD}";\n`, "1:SECRET_PASSWORD:warning"],
    ["a nullable typed field", "src/a.ts", `class A { password?: string | null = "${PASSWORD}"; }\n`, "1:SECRET_PASSWORD:warning"],
    ["a JSON key", "config/c.json", `{"password": "${PASSWORD}"}\n`, "1:SECRET_PASSWORD:warning"],
    ["a bracketed key", "src/a.js", `env["password"] = "${PASSWORD}";\n`, "1:SECRET_PASSWORD:warning"],
    ["a JSON config", "config/prod.json", `{"stripe": "${STRIPE}"}\n`, "1:SECRET_API_KEY:critical"],
    ["a public script", "public/config.js", `window.KEY = "${STRIPE}";\n`, "1:SECRET_API_KEY:critical"],
    ["a public page", "public/index.html", `<script>var k = "${STRIPE}"</script>\n`, "1:SECRET_API_KEY:critical"],
    ["a YAML file", "config/app.yml", `token: ${GITHUB}\n`, "1:SECRET_API_KEY:critical"],
    ["a generated file", "src/gen.ts", `// @generated\nexport const k = "${STRIPE}";\n`, "2:SECRET_API_KEY:critical"],
    ["a file with a very long line", "src/long.ts", `const x = "${"a".repeat(3000)}";\nexport const k = "${STRIPE}";\n`, "2:SECRET_API_KEY:critical"],
  ])("in %s", async (_name, file, content, expected) => {
    expect(summary(await scan({ [file]: content }))).toEqual([`${file}:${expected}`]);
  });
});

describe("labels, schemas and identifiers are not secrets", () => {
  test.each([
    ["a translation", "locales/en.json", `{"password": "Password", "pwd": "auth.password.label"}\n`],
    ["an accented translation", "locales/de.json", `{"password": "Kennwort", "passwd": "Contraseña"}\n`],
    ["a translated sentence", "locales/fr.json", `{"password": "Mot de passe oublié ?"}\n`],
    ["a schema type", "openapi.yaml", `password: "string"\n`],
    ["a ternary over input types", "src/a.tsx", `export const type = show ? "password" : "text";\n`],
    ["a commented YAML example", "config/app.yml", `# password: "${PASSWORD}"\n`],
    ["spinner classes", "public/spin.css", `.sk-circle-fade-dot-1-animation-delay {}\n`],
    ["a documented example", "README.md", `password = "${PASSWORD}"\n`],
  ])("%s", async (_name, file, content) => {
    expect(await scan({ [file]: content })).toEqual([]);
  });

  test("a key in documentation or an env template is a warning", async () => {
    expect(summary(await scan({ "README.md": `${STRIPE}\n`, ".env.example": `K=${GITHUB}\n` }))).toEqual([
      ".env.example:1:SECRET_API_KEY:warning",
      "README.md:1:SECRET_API_KEY:warning",
    ]);
  });
});

describe("files that are not scanned are reported", () => {
  test("an oversized file is named in a warning", async () => {
    const issues = await scan({ "data/big.json": "x".repeat(5 * 1024 * 1024 + 1) });
    expect(issues.map((i) => `${i.code}:${i.severity}`)).toEqual(["SECRET_SCAN_INCOMPLETE:warning"]);
    expect(issues[0]?.message).toContain("data/big.json (too large)");
  });
});

describe("matching stays linear", () => {
  test.each([["a."], ["eyJ-"], ["password "], ["Bearer "], ["sk-"]])("a long run of %j", (unit) => {
    const started = Date.now();
    findSecrets(unit.repeat(200_000 / unit.length) + " ".repeat(100_000));
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe("suppression cannot silence a critical secret in CI", () => {
  const files = { "src/a.ts": `export const k = "${STRIPE}"; // muraqib-ignore-secret\n`, "src/b.ts": `export const k = "${GITHUB}";\n`, ".muraqibignore": "src/b.ts\n" };
  const audit = async (noIgnore: boolean, extra: Record<string, string> = {}): Promise<string[]> => {
    const { results } = await collectAuditResults({ projectRoot: project({ ...files, ...extra }), modules: ["secret"], noIgnore });
    return summary(results.flatMap((r) => r.issues));
  };

  test("outside CI both are listed by location", async () => {
    vi.stubEnv("CI", "false");
    expect(await audit(false)).toEqual(["src/a.ts:1:SECRET_SUPPRESSED:info", "src/b.ts:1:SECRET_SUPPRESSED:info"]);
  });

  test("in CI both still block", async () => {
    vi.stubEnv("CI", "true");
    expect(await audit(false)).toEqual(["src/a.ts:1:SECRET_API_KEY:critical", "src/b.ts:1:SECRET_API_KEY:critical"]);
  });

  test("--no-ignore reports both in full", async () => {
    vi.stubEnv("CI", "");
    expect(await audit(true)).toEqual(["src/a.ts:1:SECRET_API_KEY:critical", "src/b.ts:1:SECRET_API_KEY:critical"]);
  });

  test("the same key on an unmarked line is not hidden by the marked one", async () => {
    const issues = await scan({ "src/a.ts": `const a = "${STRIPE}"; // muraqib-ignore-secret\nconst b = "${STRIPE}";\n` });
    expect(summary(issues)).toEqual(["src/a.ts:1:SECRET_SUPPRESSED:info", "src/a.ts:2:SECRET_API_KEY:critical"]);
  });

  test("a suppressed finding never carries the value", async () => {
    const issues = await scan({ "src/a.ts": files["src/a.ts"] });
    expect(JSON.stringify(issues)).not.toContain(STRIPE.slice(-4));
  });

  test("CI is any value that is not empty or false", () => {
    expect([{ CI: "true" }, { CI: "1" }, { CI: "woodpecker" }].map(isCiEnvironment)).toEqual([true, true, true]);
    expect([{}, { CI: "" }, { CI: "false" }, { CI: "0" }].map(isCiEnvironment)).toEqual([false, false, false, false]);
  });
});

describe("the agent fixer only rewrites script files", () => {
  test.each([
    ["src/a.ts", true],
    ["config/prod.json", false],
    ["public/index.html", false],
  ])("%s", (file, handled) => {
    const issue = { module: "secret-guard", code: "SECRET_API_KEY", file } as unknown as AgentIssue;
    expect(new SecretsToEnvFixer().handles(issue)).toBe(handled);
  });
});
