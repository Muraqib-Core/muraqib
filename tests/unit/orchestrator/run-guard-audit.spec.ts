import { afterEach, describe, expect, test } from "vitest";
import { runGuardAudit } from "../../../src/index.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

const roots: string[] = [];
function project(ignore?: string): string {
  const root = makeTmpProject();
  roots.push(root);
  const secret = ["AKIA", "7QZ4KJH2MN8PX5RT"].join("");
  writeProjectFile(root, "src/a.ts", `export const key = "${secret}";\nexport const port = process.env.APP_PORT_NUMBER;\n`);
  writeProjectFile(root, "src/b.ts", `export const key = "${secret}";\n`);
  if (ignore !== undefined) writeProjectFile(root, ".muraqibignore", ignore);
  return root;
}
afterEach(() => {
  for (const r of roots.splice(0)) removeProject(r);
});

describe("runGuardAudit matches `muraqib audit`", () => {
  test("runs the secret and env-docs guards", async () => {
    const result = await runGuardAudit({ projectRoot: project() });
    const modules = result.results.map((r) => r.module);
    expect(modules).toContain("secret-guard");
    expect(modules).toContain("env-docs-guard");
    expect(result.issues.filter((i) => i.code.startsWith("SECRET_")).map((i) => i.location?.file).sort()).toEqual(["src/a.ts", "src/b.ts"]);
    expect(result.issues.some((i) => i.code === "ENV_EXAMPLE_MISSING" || i.code === "ENV_UNDOCUMENTED")).toBe(true);
  });

  test("hides issues of files in .muraqibignore from results, issues and summary", async () => {
    const all = await runGuardAudit({ projectRoot: project() });
    const filtered = await runGuardAudit({ projectRoot: project("src/b.ts\n") });
    const files = filtered.issues.map((i) => i.location?.file);
    expect(files).not.toContain("src/b.ts");
    expect(files).toContain("src/a.ts");
    expect(filtered.results.flatMap((r) => r.issues)).toHaveLength(filtered.issues.length);
    expect(filtered.summary.totalIssues).toBe(filtered.issues.length);
    expect(filtered.summary.totalIssues).toBe(all.summary.totalIssues - 1);
    expect(filtered.summary.critical + filtered.summary.errors + filtered.summary.warnings + (filtered.summary.info ?? 0)).toBe(filtered.summary.totalIssues);
    expect(all.summary.critical - filtered.summary.critical).toBe(1);
  });

  test("without an ignore file the result is the plain orchestrator result", async () => {
    const result = await runGuardAudit({ projectRoot: project() });
    expect(result.success).toBe(true);
    expect(result.summary.totalIssues).toBe(result.issues.length);
  });
});
