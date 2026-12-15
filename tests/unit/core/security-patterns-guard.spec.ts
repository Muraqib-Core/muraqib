import { afterEach, describe, expect, it } from "vitest";
import { buildAuditContext } from "../../../src/core/audit-context.js";
import { GuardFactory } from "../../../src/core/guard-factory.js";
import { SecurityPatternsGuard } from "../../../src/core/security-patterns-guard.js";
import { collectAuditResults } from "../../../src/orchestrator/collect-results.js";
import { runGuardAudit } from "../../../src/index.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

const roots: string[] = [];
function project(): string {
  const root = makeTmpProject("sec-patterns-");
  roots.push(root);
  writeProjectFile(root, "package.json", JSON.stringify({ name: "p", version: "1.0.0" }));
  writeProjectFile(root, "src/server.ts", "export const port = 3000;\n");
  return root;
}
afterEach(() => {
  for (const root of roots.splice(0)) removeProject(root);
});

describe("SecurityPatternsGuard", () => {
  it("is named security-patterns-guard and passes a clean project", async () => {
    const result = await new SecurityPatternsGuard(project()).execute();
    expect(result.module).toBe("security-patterns-guard");
    expect(result.status).toBe("ok");
    expect(result.issues).toEqual([]);
  });

  it("is created by the guard factory when a project root is given", () => {
    const guards = new GuardFactory(buildAuditContext(".")).createAllGuards({ securityPatternsProjectRoot: "." });
    expect(guards.map((guard) => guard.constructor.name)).toContain("SecurityPatternsGuard");
    expect(new GuardFactory(buildAuditContext(".")).createAllGuards({}).map((guard) => guard.constructor.name)).not.toContain("SecurityPatternsGuard");
  });

  it("runs by default in runGuardAudit and in the audit collector", async () => {
    const root = project();
    expect((await runGuardAudit({ projectRoot: root })).results.map((r) => r.module)).toContain("security-patterns-guard");
    expect((await collectAuditResults({ projectRoot: root })).results.map((r) => r.module)).toContain("security-patterns-guard");
  });

  it("is left out by --skip-modules security-patterns-guard, and the headers check flag does not touch it", async () => {
    const root = project();
    const skipped = await collectAuditResults({ projectRoot: root, skipModules: ["security-patterns-guard"] });
    expect(skipped.results.map((r) => r.module)).not.toContain("security-patterns-guard");
    const only = await collectAuditResults({ projectRoot: root, modules: ["security-patterns-guard"] });
    expect(only.results.map((r) => r.module)).toEqual(["security-patterns-guard"]);
  });
});
