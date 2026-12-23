import { afterEach, describe, expect, test } from "vitest";
import { findSecrets, isExposedEnvValue, isExposedPackageValue } from "../../../src/core/secret-detector.js";
import { SECRET_IGNORE_MARKER, SecretGuard } from "../../../src/core/secret-guard.js";
import type { SecretScanTarget } from "../../../src/core/secret-guard.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

const AWS_KEY = "AKIAIOSFODNN7EXAMPLE";
const AWS_SECRET = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";
const STRIPE_SK_TEST = "sk_test_" + "4eC39HqLyjWDarjtT1zdp7dc";
const STRIPE_PK_TEST = "pk_test_" + "TYooMQauvdEDq54NiTphI7jx";
const GITHUB_DOCS_TOKEN = "ghp_16C7e42F292c6912E7710c838347Ae178B4a";
const REAL_FORMAT_AWS = "AKIAQ3Z7XK2M9PLR4TVB";

const detect = (text: string) => findSecrets(text, { includeHeuristics: false, ignorePlaceholders: true });

describe("findSecrets: documented examples and placeholders", () => {
  test.each([
    `const accessKeyId = "${AWS_KEY}";`,
    `const secretAccessKey = "${AWS_SECRET}";`,
    `aws_secret_access_key = "${AWS_SECRET}"`,
    `stripe("${STRIPE_SK_TEST}")`,
    `const pk = "${STRIPE_PK_TEST}";`,
    `const token = "${GITHUB_DOCS_TOKEN}";`,
    `const token = "ghp_${"x".repeat(36)}";`,
    `const key = "sk_live_${"x".repeat(24)}";`,
    `const key = "sk-your-key-here-1234567890abcdef";`,
    `apiKey: "your-api-key-here"`,
    `const apiKey = "changeme"`,
    `password = "<token>"`,
    `oauth_token = "${"x".repeat(24)}"`,
    `AWS_ACCESS_KEY_ID=AKIAZZZZZZZZZZZZEXAMPLE`,
  ])("reports nothing for %s", (line) => {
    expect(detect(line)).toEqual([]);
  });

  test("a real-format AWS key is still critical", () => {
    const matches = detect(`const k = "${REAL_FORMAT_AWS}";`);
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ type: "api_key", blocking: true });
  });

  test("a doctored example (one character changed) is a real-format key again", () => {
    expect(detect(`const k = "AKIAIOSFODNN7EXAMPLF";`)).toHaveLength(1);
    expect(detect(`const k = "sk_test_${"4eC39HqLyjWDarjtT1zdp7dd"}";`).filter((m) => m.blocking)).toEqual([]);
    expect(detect(`const k = "ghp_16C7e42F292c6912E7710c838347Ae178B4b";`)[0]).toMatchObject({ blocking: true });
  });

  test("without ignorePlaceholders the example is still found (detectSecretsInText keeps every rule)", () => {
    expect(findSecrets(`const k = "${AWS_KEY}";`)).toHaveLength(1);
  });

  test("a webhook secret that is only a placeholder no longer blocks", () => {
    const matches = detect(`webhook_secret = "whsec_${"x".repeat(26)}"`);
    expect(matches.filter((m) => m.blocking)).toEqual([]);
  });
});

describe("env and package values", () => {
  test("the AWS documentation values are not exposed secrets", () => {
    expect(isExposedEnvValue("AWS_ACCESS_KEY_ID", AWS_KEY, new Set())).toBe(false);
    expect(isExposedEnvValue("AWS_SECRET_ACCESS_KEY", AWS_SECRET, new Set())).toBe(false);
    expect(isExposedPackageValue("stripeKey", STRIPE_SK_TEST)).toBe(false);
  });

  test("a real-format AWS key in an env value is still exposed", () => {
    expect(isExposedEnvValue("AWS_ACCESS_KEY_ID", REAL_FORMAT_AWS, new Set())).toBe(true);
    expect(isExposedPackageValue("awsKey", REAL_FORMAT_AWS)).toBe(true);
  });
});

const target = (file: string, text: string): SecretScanTarget => ({ file, lines: [{ line: 1, text }] });
const scan = (...targets: SecretScanTarget[]) => new SecretGuard({ targets }).run();

describe("SecretGuard (added lines)", () => {
  test("the AWS documentation key in source is not reported", async () => {
    expect((await scan(target("src/aws.ts", `const k = "${AWS_KEY}";`))).issues).toEqual([]);
  });

  test("a real-format key in documentation or an env template is demoted to a warning, not hidden", async () => {
    for (const file of ["README.md", "docs/setup.md", ".env.example"]) {
      const result = await scan(target(file, `AWS_ACCESS_KEY_ID=${REAL_FORMAT_AWS}`));
      expect(result.issues, file).toHaveLength(1);
      expect(result.issues[0], file).toMatchObject({ severity: "warning" });
      expect(result.issues[0]?.tags).toContain("documentation");
    }
  });

  test("the same key in source stays critical", async () => {
    const result = await scan(target("src/aws.ts", `const k = "${REAL_FORMAT_AWS}";`));
    expect(result.issues[0]).toMatchObject({ severity: "critical" });
  });

  test("the ignore marker still suppresses a real-format key", async () => {
    const result = await scan(target("src/aws.ts", `const k = "${REAL_FORMAT_AWS}"; // ${SECRET_IGNORE_MARKER}`));
    expect(result.issues).toEqual([]);
  });
});

describe("SecretGuard (project scope)", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const r of roots.splice(0)) removeProject(r);
  });

  test("documented examples in a normal source file are not reported, a real-format key is", async () => {
    const root = makeTmpProject();
    roots.push(root);
    writeProjectFile(
      root,
      "src/aws.ts",
      [`export const a = "${AWS_KEY}";`, `export const b = "${AWS_SECRET}";`, `export const c = "${STRIPE_SK_TEST}";`, `export const d = "${REAL_FORMAT_AWS}";`, ""].join("\n")
    );
    const result = await SecretGuard.forProject({ projectRoot: root }).execute();
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({ severity: "critical", location: { file: "src/aws.ts", line: 4 } });
  });

  test("the ignore marker still works in project scope", async () => {
    const root = makeTmpProject();
    roots.push(root);
    writeProjectFile(root, "src/aws.ts", `export const d = "${REAL_FORMAT_AWS}"; // ${SECRET_IGNORE_MARKER}\n`);
    const issues = (await SecretGuard.forProject({ projectRoot: root, ci: false }).execute()).issues;
    expect(issues.map((i) => i.code)).toEqual(["SECRET_SUPPRESSED"]);
  });
});

describe("SecretGuard: self-declared dummies in tests and fixtures", () => {
  const DUMMY = "sk-test-" + "1234567890abcdef".repeat(2);
  const line = `const apiKey = "${DUMMY}";`;
  const RANDOM = `const apiKey = "sk-test-${"aB3dE5gH7jK9mN2pQ4rS6tU8vW0xYz"}";`;
  const roots: string[] = [];
  afterEach(() => {
    for (const r of roots.splice(0)) removeProject(r);
  });

  const testFiles = ["tests/auth.test.ts", "src/auth.spec.ts", "src/__tests__/auth.ts", "test\\auth.js", "src/__fixtures__/keys.ts", "fixtures/keys.json", "src/__mocks__/api.ts"];
  const otherFiles = ["src/auth.ts", "examples/auth.ts", "scripts/seed.ts", "src/testing.ts", "README.md"];

  test.each(testFiles)("not reported in %s", async (file) => {
    expect((await scan(target(file, line))).issues).toEqual([]);
  });

  test.each(otherFiles)("still reported in %s", async (file) => {
    expect((await scan(target(file, line))).issues).toHaveLength(1);
  });

  test("a random body in a test file is still reported", async () => {
    expect((await scan(target("tests/auth.test.ts", RANDOM))).issues).toHaveLength(1);
  });

  test("project scope drops the dummy in a test and keeps it in source", async () => {
    const root = makeTmpProject();
    roots.push(root);
    writeProjectFile(root, "tests/auth.test.ts", `${line}\n`);
    writeProjectFile(root, "tests/real.test.ts", `${RANDOM}\n`);
    writeProjectFile(root, "src/auth.ts", `export ${line}\n`);
    const issues = (await SecretGuard.forProject({ projectRoot: root, ci: false }).execute()).issues;
    expect(issues.map((i) => [i.location?.file, i.severity])).toEqual([
      ["src/auth.ts", "critical"],
      ["tests/real.test.ts", "warning"],
    ]);
  });

  test("without a file or without ignorePlaceholders the dummy is still found", () => {
    expect(detect(line)).toHaveLength(1);
    expect(findSecrets(line, { file: "tests/auth.test.ts" })).toHaveLength(1);
  });
});
