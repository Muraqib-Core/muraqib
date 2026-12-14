import { afterEach, describe, expect, test } from "vitest";
import { EnvDocsGuard } from "../../../src/core/env-docs-guard.js";
import { SecretGuard } from "../../../src/core/secret-guard.js";
import type { AuditIssue } from "../../../src/core/types.js";
import { collectAuditResults } from "../../../src/orchestrator/collect-results.js";
import { ENV_MARKER, SECRET_MARKER } from "../../../src/utils/muraqib-ignore.js";
import { fakeSecret, makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) removeProject(r);
});
function project(files: Record<string, string>): string {
  const root = makeTmpProject("agent-v2-marker-");
  roots.push(root);
  for (const [name, content] of Object.entries(files)) writeProjectFile(root, name, content);
  return root;
}

async function secrets(root: string): Promise<AuditIssue[]> {
  return (await SecretGuard.forProject({ projectRoot: root }).execute()).issues;
}
async function envIssues(root: string): Promise<AuditIssue[]> {
  return (await new EnvDocsGuard(root).execute()).issues;
}

describe("secret marker", () => {
  test("a marked line is skipped, other lines are still reported with correct line numbers", async () => {
    const root = project({
      "src/a.ts": `const a = "${fakeSecret()}"; // ${SECRET_MARKER}\nconst b = "${fakeSecret()}";\n`,
    });
    expect((await secrets(root)).map((i) => i.location?.line)).toEqual([2]);
  });

  test("without the marker the secret is reported", async () => {
    const root = project({ "src/a.ts": `const a = "${fakeSecret()}";\n` });
    expect(await secrets(root)).toHaveLength(1);
  });

  test("files in .muraqibignore are hidden from the audit, and counted", async () => {
    const root = project({ "src/a.ts": `const a = "${fakeSecret()}";\n`, ".muraqibignore": "src/a.ts\n" });
    const { results, ignored } = await collectAuditResults({ projectRoot: root, modules: ["secret"] });
    expect(results.flatMap((r) => r.issues)).toEqual([]);
    expect(ignored).toEqual({ issues: 1, files: 1 });
  });
});

describe("env marker", () => {
  const read = (name: string, marked = false): string => `const v = process.env.${name};${marked ? ` // ${ENV_MARKER}` : ""}\n`;

  test("a variable used only on ignored lines is not reported", async () => {
    const root = project({ "src/a.ts": read("ONLY_HERE", true), ".env.example": "OTHER=1\n" });
    expect(await envIssues(root)).toEqual([]);
  });

  test("only ignored usages do not trigger ENV_EXAMPLE_MISSING", async () => {
    expect(await envIssues(project({ "src/a.ts": read("ONLY_HERE", true) }))).toEqual([]);
  });

  test("also used elsewhere: reported at the first non-ignored usage", async () => {
    const root = project({
      "src/a.ts": read("SHARED", true),
      "src/b.ts": `\n${read("SHARED")}${read("SHARED")}`,
      ".env.example": "OTHER=1\n",
    });
    const issues = await envIssues(root);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ location: { file: "src/b.ts", line: 2 }, code: "ENV_UNDOCUMENTED" });
  });

  test("only the marked line is skipped inside one file", async () => {
    const root = project({ "src/a.ts": `${read("FIRST", true)}${read("SECOND")}`, ".env.example": "OTHER=1\n" });
    const issues = await envIssues(root);
    expect(issues.map((i) => i.message.split(" ")[0])).toEqual(["SECOND"]);
    expect(issues[0]?.location?.line).toBe(2);
  });

  test("the env guard skips files in .muraqibignore, other files still count", async () => {
    const root = project({
      "src/a.ts": read("IGN"),
      "src/b.ts": read("REAL"),
      ".env.example": "OTHER=1\n",
      ".muraqibignore": "src/a.ts\n",
    });
    expect((await envIssues(root)).map((i) => i.location?.file)).toEqual(["src/b.ts"]);
  });
});
