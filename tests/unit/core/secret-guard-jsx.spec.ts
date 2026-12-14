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
