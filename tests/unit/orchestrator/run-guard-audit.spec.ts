import { afterEach, describe, expect, test, vi } from "vitest";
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

  test("runs the react guard and reports an async effect", async () => {
    const root = project();
    writeProjectFile(root, "src/App.tsx", "export function App() {\n  useEffect(async () => { await load(); }, []);\n  return <p>Don't panic</p>;\n}\n");
    const result = await runGuardAudit({ projectRoot: root });
    expect(result.results.map((r) => r.module)).toContain("react-guard");
    expect(result.issues.filter((i) => i.code === "REACT_ASYNC_EFFECT").map((i) => [i.severity, i.location?.file, i.location?.line])).toEqual([["warning", "src/App.tsx", 2]]);
  });

  test("lists a secret in a .muraqibignore'd file as suppressed outside CI", async () => {
    vi.stubEnv("CI", "");
    const all = await runGuardAudit({ projectRoot: project() });
    const filtered = await runGuardAudit({ projectRoot: project("src/b.ts\n") });
    expect(filtered.issues.filter((i) => i.location?.file === "src/b.ts").map((i) => `${i.code}:${i.severity}`)).toEqual(["SECRET_SUPPRESSED:info"]);
    expect(filtered.summary.totalIssues).toBe(all.summary.totalIssues);
    expect(all.summary.critical - filtered.summary.critical).toBe(1);
    vi.unstubAllEnvs();
  });

  test("keeps a critical secret in a .muraqibignore'd file blocking in CI", async () => {
    vi.stubEnv("CI", "true");
    const filtered = await runGuardAudit({ projectRoot: project("src/b.ts\n") });
    expect(filtered.issues.filter((i) => i.location?.file === "src/b.ts").map((i) => i.severity)).toEqual(["critical"]);
    vi.unstubAllEnvs();
  });

  test("without an ignore file the result is the plain orchestrator result", async () => {
    const result = await runGuardAudit({ projectRoot: project() });
    expect(result.success).toBe(true);
    expect(result.summary.totalIssues).toBe(result.issues.length);
  });
});
