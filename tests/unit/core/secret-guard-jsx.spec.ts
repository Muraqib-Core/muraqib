import { afterEach, describe, expect, test } from "vitest";
import { collectUsages } from "../../../src/core/env-docs-guard.js";
import { SecretGuard } from "../../../src/core/secret-guard.js";
import type { AuditIssue } from "../../../src/core/types.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

const roots: string[] = [];
const project = (): string => {
  const root = makeTmpProject();
  roots.push(root);
  return root;
};
afterEach(() => {
  for (const r of roots.splice(0)) removeProject(r);
});
const scan = async (root: string): Promise<AuditIssue[]> => (await SecretGuard.forProject({ projectRoot: root }).execute()).issues;
// Built at run time so that no secret-looking literal sits in this file.
const PASSWORD = ["Zq8vK2", "mNx9Rt!"].join("");
const assign = `const password = "${PASSWORD}";`;

describe("JSX text does not change what the project scan sees", () => {
  test.each([
    ["an apostrophe", "<p>Don't</p>"],
    ["a url in text", "<a>see http://x.io</a>"],
    ["a /* in text", "<p>use a /* wildcard</p>"],
    ["a lone backtick", "<p>press ` here</p>"],
    ["a // line in text", "<p>\n    // not a comment\n  </p>"],
  ])("a password after %s is still found", async (_name, text) => {
    const root = project();
    writeProjectFile(root, "src/view.js", `export const View = () => (\n  ${text}\n);\n${assign}\n`);
    const issues = await scan(root);
    expect(issues.map((i) => `${i.code}:${i.location?.line}`)).toEqual([expect.stringMatching(/^SECRET_PASSWORD:\d+$/)]);
  });

  test("a doc comment with a password is still skipped, JSX text next to it or not", async () => {
    const root = project();
    writeProjectFile(root, "src/view.js", `export const View = () => <p>Don't</p>;\n// ${assign}\n`);
    expect(await scan(root)).toEqual([]);
  });

  test("an environment read after JSX text with a backtick is still collected", () => {
    const root = project();
    writeProjectFile(root, "src/view.js", "export const View = () => (\n  <p>press ` here</p>\n);\nexport const url = process.env.API_URL;\n");
    expect([...collectUsages(root).keys()]).toEqual(["API_URL"]);
  });

  test("an environment read inside JSX text is not a usage", () => {
    const root = project();
    writeProjectFile(root, "src/view.js", "export const View = () => <p>set process.env.NOT_A_READ first</p>;\n");
    expect([...collectUsages(root).keys()]).toEqual([]);
  });
});

describe("SecretGuard reads every TypeScript and JavaScript extension", () => {
  const stripe = ["sk", "live", "A1b2C3d4E5f6G7h8I9j0K1l2"].join("_");
  const line = `export const key = "${stripe}";\n`;
  const codes = async (root: string): Promise<string[]> => (await scan(root)).map((i) => `${i.location?.file}:${i.code}:${i.severity}`);

  test.each(["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"])("a live key in a .%s file is a critical finding", async (ext) => {
    const root = project();
    writeProjectFile(root, `src/a.${ext}`, line);
    expect(await codes(root)).toEqual([`src/a.${ext}:SECRET_API_KEY:critical`]);
  });

  test.each(["json", "css", "vue", "d.ts"])("a live key in a .%s file is a critical finding too", async (ext) => {
    const root = project();
    writeProjectFile(root, `src/a.${ext}`, line);
    expect(await codes(root)).toEqual([`src/a.${ext}:SECRET_API_KEY:critical`]);
  });

  test.each(["tests/a.tsx", "src/a.test.tsx", "src/a.spec.jsx", "src/a.test.mjs", "src/__tests__/a.cjs"])("a key in the test file %s is only a warning", async (file) => {
    const root = project();
    writeProjectFile(root, file, line);
    expect(await codes(root)).toEqual([`${file}:SECRET_API_KEY:warning`]);
  });

  test("a secret in a JSX attribute is found", async () => {
    const root = project();
    writeProjectFile(root, "src/View.tsx", `export const View = () => <Client apiKey="${stripe}" label="Don't" />;\n`);
    expect(await codes(root)).toEqual(["src/View.tsx:SECRET_API_KEY:critical"]);
  });

  test("a secret in a JSX expression container is found", async () => {
    const root = project();
    writeProjectFile(root, "src/View.jsx", `export const View = () => <Client token={"${stripe}"}>it's</Client>;\n`);
    expect(await codes(root)).toEqual(["src/View.jsx:SECRET_API_KEY:critical"]);
  });

  test("a secret in a template literal inside JSX is found", async () => {
    const root = project();
    writeProjectFile(root, "src/View.tsx", `export const View = () => <img src={\`https://x.io/?k=\${"${stripe}"}\`} alt="don't" />;\n`);
    expect(await codes(root)).toEqual(["src/View.tsx:SECRET_API_KEY:critical"]);
  });

  test("a secret that sits in JSX text is still found: text is not code, but a key in a page is a leak", async () => {
    const root = project();
    writeProjectFile(root, "src/View.tsx", `export const View = () => <pre>${stripe}</pre>;\n`);
    expect(await codes(root)).toEqual(["src/View.tsx:SECRET_API_KEY:critical"]);
  });

  test("a weak password after JSX text with an apostrophe, a url and a backtick is found in .tsx", async () => {
    const root = project();
    writeProjectFile(root, "src/View.tsx", `export const View = () => (\n  <p>Don't see http://x.io or press \`</p>\n);\n${assign}\n`);
    expect((await codes(root)).map((c) => c.replace(/:\d+$/, ""))).toEqual(["src/View.tsx:SECRET_PASSWORD:warning"]);
  });

  test("a Basic credential and a URL password are found in a .tsx file too", async () => {
    const root = project();
    const header = Buffer.from(`svc:${PASSWORD}`).toString("base64");
    writeProjectFile(root, "src/View.tsx", `export const h = { Authorization: "Basic ${header}" };\nexport const u = "https://svc:${PASSWORD}@host.io";\n`);
    expect(await codes(root)).toEqual(["src/View.tsx:SECRET_BASIC_AUTH:warning", "src/View.tsx:SECRET_URL_CREDENTIAL:warning"]);
  });

  test("generated, minified and public files are read; build output is not", async () => {
    const root = project();
    writeProjectFile(root, "src/a.min.js", line);
    writeProjectFile(root, "src/gen.tsx", `// @generated\n${line}`);
    writeProjectFile(root, "public/vendor.js", line);
    writeProjectFile(root, "build/out.js", line);
    expect((await codes(root)).map((c) => c.split(":")[0])).toEqual(["public/vendor.js", "src/a.min.js", "src/gen.tsx"]);
  });

  test("a secret in a real .env file is left to ConfigGuard", async () => {
    const root = project();
    writeProjectFile(root, ".env.local", `KEY=${stripe}\n`);
    expect(await codes(root)).toEqual([]);
  });
});
