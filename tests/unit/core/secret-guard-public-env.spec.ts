import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { SecretGuard } from "../../../src/core/secret-guard.js";
import type { AuditIssue } from "../../../src/core/types.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

const roots: string[] = [];
const project = (files: Record<string, string>): string => {
  const root = makeTmpProject("public-env-");
  roots.push(root);
  for (const [name, content] of Object.entries(files)) writeProjectFile(root, name, content);
  return root;
};
afterEach(() => {
  for (const r of roots.splice(0)) removeProject(r);
});
const scan = async (root: string): Promise<AuditIssue[]> => (await SecretGuard.forProject({ projectRoot: root }).execute()).issues;
const publicEnv = async (root: string): Promise<AuditIssue[]> => (await scan(root)).filter((issue) => issue.code === "REACT_PUBLIC_ENV_SECRET");
const where = (issues: readonly AuditIssue[]): string[] => issues.map((i) => `${i.location?.file}:${i.location?.line}`);

// Built at run time so that no secret-looking literal sits in this file.
const VALUE = ["Zk3fQ9vL", "2mXp8TnR4wYb7sD1"].join("");

describe("REACT_PUBLIC_ENV_SECRET in .env files", () => {
  test("a secret-named NEXT_PUBLIC_ variable with a real-looking value is a warning, in a folder without git", async () => {
    const root = project({ ".env": `NEXT_PUBLIC_SITE_URL=http://localhost\nNEXT_PUBLIC_API_SECRET=${VALUE}\n` });
    expect(existsSync(join(root, ".git"))).toBe(false);
    const issues = await publicEnv(root);
    expect(issues.map((i) => [i.severity, i.module, i.location])).toEqual([["warning", "secret-guard", { file: ".env", line: 2 }]]);
  });

  test("a gitignored .env.local is still scanned", async () => {
    const root = project({ ".gitignore": ".env.local\n", ".env.local": `VITE_ADMIN_PASSWORD=${VALUE}\n`, ".env.production": `REACT_APP_AUTH_TOKEN=${VALUE}\n` });
    expect(where(await publicEnv(root))).toEqual([".env.local:1", ".env.production:1"]);
  });

  test("all six public prefixes", async () => {
    const names = ["NEXT_PUBLIC_API_SECRET", "VITE_API_SECRET", "REACT_APP_API_SECRET", "EXPO_PUBLIC_API_SECRET", "GATSBY_API_SECRET", "PUBLIC_API_SECRET"];
    const root = project({ ".env": names.map((name) => `${name}=${VALUE}`).join("\n") });
    expect(where(await publicEnv(root))).toEqual(names.map((_n, index) => `.env:${index + 1}`));
  });

  test("the message holds the variable name, never the value", async () => {
    const root = project({ ".env": `NEXT_PUBLIC_API_SECRET=${VALUE}\n` });
    const issues = await publicEnv(root);
    expect(issues).toHaveLength(1);
    expect(JSON.stringify(issues)).not.toContain(VALUE);
    expect(issues[0]?.message).toContain("NEXT_PUBLIC_API_SECRET");
  });

  test.each([
    ["an empty value", "NEXT_PUBLIC_API_SECRET="],
    ["a placeholder", "NEXT_PUBLIC_API_SECRET=your-secret-here"],
    ["a reference", "NEXT_PUBLIC_API_SECRET=${API_SECRET}"],
    ["a server-only variable", `API_SECRET=${VALUE}`],
    ["the anon key", `NEXT_PUBLIC_SUPABASE_ANON_KEY=${VALUE}`],
    ["a publishable key", `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=${VALUE}`],
    ["a site key", `VITE_RECAPTCHA_SITE_KEY=${VALUE}`],
    ["a URL", `NEXT_PUBLIC_API_URL=https://api.example.com/${VALUE}`],
    ["a comment", `# NEXT_PUBLIC_API_SECRET=${VALUE}`],
    ["the ignore marker", `NEXT_PUBLIC_API_SECRET=${VALUE} # muraqib-ignore-secret`],
  ])("%s is not reported", async (_why, line) => {
    expect(await publicEnv(project({ ".env": `${line}\n` }))).toEqual([]);
  });

  test("a template (.env.example) with a real-looking value is reported, with placeholders it is not", async () => {
    const root = project({ ".env.example": `NEXT_PUBLIC_API_SECRET=${VALUE}\nVITE_ADMIN_PASSWORD=<password>\n` });
    expect(where(await publicEnv(root))).toEqual([".env.example:1"]);
  });

  test("a .env.test file is left to the tests", async () => {
    expect(await publicEnv(project({ ".env.test": `NEXT_PUBLIC_API_SECRET=${VALUE}\n` }))).toEqual([]);
  });

  test("CRLF env files report the right line", async () => {
    const root = project({ ".env": `NEXT_PUBLIC_SITE_URL=http://x\r\nNEXT_PUBLIC_API_SECRET=${VALUE}\r\n` });
    expect(where(await publicEnv(root))).toEqual([".env:2"]);
  });

  test("only the project root is read, not nested folders", async () => {
    expect(await publicEnv(project({ "apps/web/.env": `NEXT_PUBLIC_API_SECRET=${VALUE}\n` }))).toEqual([]);
  });

  test("a file in .muraqibignore is hidden by the audit's ignore filter (same path form as the issue)", async () => {
    const root = project({ ".env.local": `NEXT_PUBLIC_API_SECRET=${VALUE}\n`, ".muraqibignore": ".env.local\n" });
    const { loadIgnoreMatcher } = await import("../../../src/utils/muraqib-ignore.js");
    const issues = await publicEnv(root);
    expect(issues.map((i) => loadIgnoreMatcher(root)?.(i.location?.file ?? ""))).toEqual([true]);
  });
});

describe("REACT_PUBLIC_ENV_SECRET in source", () => {
  test("a read of a secret-named public variable is reported once per name, at its first read", async () => {
    const root = project({
      "src/a.ts": "export const k = process.env.NEXT_PUBLIC_API_SECRET;\n",
      "src/b.tsx": "export const A = () => <p>Don't</p>;\nexport const k = import.meta.env.VITE_ADMIN_PASSWORD;\nexport const j = process.env.NEXT_PUBLIC_API_SECRET;\n",
    });
    const issues = await publicEnv(root);
    expect(where(issues)).toEqual(["src/a.ts:1", "src/b.tsx:2"]);
    expect(issues.every((i) => i.severity === "warning")).toBe(true);
  });

  test("public-by-design names, server variables, comments and tests are not reported", async () => {
    const root = project({
      "src/a.ts": "// process.env.NEXT_PUBLIC_API_SECRET\nconst a = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;\nconst b = process.env.API_SECRET;\nconst c = \"process.env.NEXT_PUBLIC_API_SECRET\";\n",
      "src/a.test.ts": "const d = process.env.NEXT_PUBLIC_API_SECRET;\n",
      "tests/b.ts": "const d = process.env.VITE_ADMIN_PASSWORD;\n",
    });
    expect(await publicEnv(root)).toEqual([]);
  });

  test("the ignore marker silences a read", async () => {
    expect(await publicEnv(project({ "src/a.ts": "const k = process.env.NEXT_PUBLIC_API_SECRET; // muraqib-ignore-secret\n" }))).toEqual([]);
  });

  test("an env entry and a read of the same variable are two issues in two files", async () => {
    const root = project({ ".env": `NEXT_PUBLIC_API_SECRET=${VALUE}\n`, "src/a.ts": "export const k = process.env.NEXT_PUBLIC_API_SECRET;\n" });
    expect(where(await publicEnv(root))).toEqual([".env:1", "src/a.ts:1"]);
  });
});

describe("the hook scope is unchanged", () => {
  test("added lines of an env file are judged as before (no REACT_PUBLIC_ENV_SECRET)", async () => {
    const guard = new SecretGuard({ targets: [{ file: ".env", lines: [{ line: 1, text: `NEXT_PUBLIC_API_SECRET=${VALUE}` }] }] });
    expect((await guard.execute()).issues.some((i) => i.code === "REACT_PUBLIC_ENV_SECRET")).toBe(false);
  });
});
