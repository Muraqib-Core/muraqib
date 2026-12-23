import { afterEach, describe, expect, it } from "vitest";
import { buildAuditContext } from "../../../src/core/audit-context.js";
import { GuardFactory } from "../../../src/core/guard-factory.js";
import { SqlInjectionGuard } from "../../../src/core/sql-injection-guard.js";
import { collectAuditResults } from "../../../src/orchestrator/collect-results.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

const VULNERABLE = "export async function show(req, res) {\n  const sql = `SELECT secretcolumn FROM t WHERE id = ${req.params.id}`;\n  res.json(await db.query(sql));\n}\n";
const SAFE = "export async function show(req, res) {\n  res.json(await db.query('SELECT * FROM t WHERE id = $1', [req.params.id]));\n}\n";

const roots: string[] = [];
function project(files: Record<string, string>): string {
  const root = makeTmpProject("sql-injection-");
  roots.push(root);
  writeProjectFile(root, "package.json", JSON.stringify({ name: "p", version: "1.0.0" }));
  for (const [file, content] of Object.entries(files)) writeProjectFile(root, file, content);
  return root;
}
afterEach(() => {
  for (const root of roots.splice(0)) removeProject(root);
});
const modulesOf = async (root: string, modules?: string[]): Promise<string[]> => (await collectAuditResults({ projectRoot: root, modules })).results.map((r) => r.module);

describe("SqlInjectionGuard", () => {
  it("reports a warning with the path from the request to the query, and never the query", async () => {
    const result = await new SqlInjectionGuard(project({ "src/a.js": VULNERABLE })).run();
    expect(result).toMatchObject({ module: "sql-injection-guard", status: "warning" });
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({ code: "SEC_SQL_INJECTION", severity: "warning", location: { file: "src/a.js", line: 3 } });
    expect(result.issues[0]?.message).toBe("src/a.js:3 request input from `req.params.id` (line 2) becomes part of the SQL text of `query()` through `sql`");
    expect(JSON.stringify(result)).not.toContain("secretcolumn");
  });

  it("names the call chain from the controller to the SQL call, and never the query", async () => {
    const code = [
      "class UserRepository {",
      "  findByName(name) { return db.query(`SELECT secretcolumn FROM users WHERE name = '${name}'`); }",
      "}",
      "const users = new UserRepository();",
      "function lookup(filter) { return users.findByName(filter.name); }",
      "export const list = (req, res) => lookup(req.query);",
      "",
    ].join("\n");
    const result = await new SqlInjectionGuard(project({ "src/a.js": code })).run();
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({ location: { file: "src/a.js", line: 2 } });
    expect(result.issues[0]?.message).toBe("src/a.js:2 request input from `req.query` (line 6) becomes part of the SQL text of `query()`; call chain: `lookup()` (line 6) -> `UserRepository.findByName()` (line 5)");
    expect(JSON.stringify(result)).not.toContain("secretcolumn");
  });

  it("names a function it did not follow", async () => {
    const result = await new SqlInjectionGuard(project({ "src/a.js": "function h(req) { db.query(`SELECT ${clean(req.query.c)} FROM t`); }\n" })).run();
    expect(result.issues[0]?.message).toContain("`clean()` on the way was not analysed");
  });

  it("is ok for a parameterized query and for a project without SQL", async () => {
    expect(await new SqlInjectionGuard(project({ "src/a.js": SAFE })).run()).toMatchObject({ status: "ok", issues: [] });
    expect(await new SqlInjectionGuard(project({ "src/a.ts": "export const a = 1;\n" })).run()).toMatchObject({ status: "ok", issues: [] });
  });

  it("skips tests, scripts, ignored files, compiled twins and marked lines", async () => {
    const marked = VULNERABLE.replace("  res.json", "  // muraqib-ignore-security: reviewed\n  res.json");
    const root = project({ "tests/a.js": VULNERABLE, "scripts/a.js": VULNERABLE, "src/old.js": VULNERABLE, "src/b.js": VULNERABLE, "src/b.ts": SAFE, "src/c.js": marked, ".muraqibignore": "src/old.js\n" });
    expect((await new SqlInjectionGuard(root).run()).issues).toEqual([]);
  });

  it("says when a file could not be analysed completely", async () => {
    const deep = `function h(req) {\n  db.query(\n${Array.from({ length: 30_000 }, () => "a +").join("\n")} a);\n}\n`;
    const result = await new SqlInjectionGuard(project({ "src/a.js": deep })).run();
    expect(result.message).toContain("1 file(s) too complex to analyse completely");
  });

  it("is opt-in: a default audit and broad filters do not run it, its name does", async () => {
    const root = project({ "src/a.js": VULNERABLE });
    expect(await modulesOf(root)).not.toContain("sql-injection-guard");
    expect(await modulesOf(root, ["guard"])).not.toContain("sql-injection-guard");
    expect(await modulesOf(root, ["security"])).not.toContain("sql-injection-guard");
    expect(await modulesOf(root, ["sql-injection-guard"])).toEqual(["sql-injection-guard"]);
    expect(new GuardFactory(buildAuditContext(".")).createAllGuards({}).map((guard) => guard.getModule())).not.toContain("sql-injection-guard");
  });
});
