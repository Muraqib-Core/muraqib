import ts from "typescript";
import { describe, expect, it } from "vitest";
import { analyzeSqlInjection } from "../../../../src/core/sql-injection/analyzer.js";
import type { AnalysisLimits } from "../../../../src/core/sql-injection/summaries.js";
import type { SqlInjectionFinding } from "../../../../src/core/sql-injection/types.js";

const analyze = (code: string, limits: Partial<AnalysisLimits> = {}): SqlInjectionFinding[] => analyzeSqlInjection(ts, code, "src/a.ts", limits).findings;
const lines = (...rows: string[]): string => rows.join("\n");
/** The call chain of each finding, as `name:line`. */
const chains = (findings: readonly SqlInjectionFinding[]): string[][] => findings.map((finding) => (finding.chain ?? []).map((step) => `${step.name}:${step.line}`));

describe("SQL injection across functions: sink summaries", () => {
  it("reports a parameter that a function of the file puts into SQL text, at the SQL call, naming the chain", () => {
    const findings = analyze(lines(
      "function find(name) {",
      "  return db.query(`SELECT * FROM t WHERE n = '${name}'`);",
      "}",
      "app.get('/x', (req, res) => find(req.query.name));",
    ));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ line: 2, sink: "query", source: "req.query.name", sourceLine: 4 });
    expect(chains(findings)).toEqual([["find:4"]]);
  });

  it("records every SQL call a parameter reaches, not only the first", () => {
    const findings = analyze(lines(
      "function both(name) {",
      "  db.query(`SELECT * FROM a WHERE n = '${name}'`);",
      "  db.query(`SELECT * FROM b WHERE n = '${name}'`);",
      "}",
      "app.get('/x', (req) => both(req.query.name));",
    ));
    expect(findings.map((finding) => finding.line)).toEqual([2, 3]);
  });

  it("follows a controller, a service and a repository, and names each call", () => {
    const findings = analyze(lines(
      "function findUser(name) {",
      "  return db.query('SELECT * FROM users WHERE name = \\'' + name + '\\'');",
      "}",
      "function lookup(filter) {",
      "  return findUser(filter.name);",
      "}",
      "app.get('/users', (req, res) => lookup(req.query));",
    ));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.line).toBe(2);
    expect(chains(findings)).toEqual([["lookup:7", "findUser:5"]]);
  });

  it("decides on the caller's value when the function passes its parameter as the whole statement", () => {
    const run = "function run(sql) { return db.query(sql); }";
    expect(analyze(lines(run, "app.get('/x', (req) => run(req.body.sql));"))).toHaveLength(1);
    expect(analyze(lines(run, "app.get('/x', (req) => run(`SELECT * FROM t WHERE id = ${req.query.id}`));"))).toHaveLength(1);
    // The result of an unknown function may be a finished, parameterized query.
    expect(analyze(lines(run, "app.get('/x', (req) => run(buildQuery(req.query)));"))).toEqual([]);
  });

  it.each([
    ["the function binds the value", "function find(n) { return db.query('SELECT * FROM t WHERE n = $1', [n]); }", "find(req.query.n)"],
    ["the caller converts it to a number", "function find(id) { return db.query(`SELECT * FROM t WHERE id = ${id}`); }", "find(Number(req.query.id))"],
    ["the input goes to another parameter", "function find(col, value) { return db.query(`SELECT * FROM t ORDER BY ${col}`, [value]); }", "find('id', req.query.v)"],
    ["the argument is a constant", "function find(col) { return db.query(`SELECT * FROM t ORDER BY ${col}`); }", "find('name')"],
    ["the function only logs it", "function note(text) { logger.info(`query for ${text}`); }", "note(req.query.n)"],
  ])("does not report when %s", (_name, declaration, call) => {
    expect(analyze(lines(declaration, `app.get('/x', (req) => ${call});`))).toEqual([]);
  });

  it("keeps a direct finding when the function itself reads the request", () => {
    const findings = analyze(lines(
      "function handler(req, res) { const id = req.query.id; return run(id); }",
      "function run(id) { return db.query(`DELETE FROM t WHERE id = ${id}`); }",
    ));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.line).toBe(2);
    expect(chains(findings)).toEqual([["run:1"]]);
  });
});

describe("SQL injection across functions: sanitizer summaries", () => {
  const COLUMNS = "const COLUMNS = ['id', 'name'];";
  /** A handler that checks `sort` with `check` and then puts it into an `ORDER BY`. */
  const handler = (check: string, use = "sort"): string => `app.get('/x', (req) => { const sort = req.query.sort; ${check}; return db.query(\`SELECT * FROM t ORDER BY \${${use}}\`); });`;

  it.each([
    ["an allow-list that throws", "function assertColumn(c) { if (!COLUMNS.includes(c)) throw new Error('bad column'); }", "assertColumn(sort)"],
    ["an allow-list that returns early from an arrow function", "const assertColumn = (c) => { if (!COLUMNS.includes(c)) { throw new TypeError(c); } };", "assertColumn(sort)"],
    ["a Set and a class method", "class V { static assertColumn(c) { if (!new Set(COLUMNS).has(c)) throw new Error(); } }", "V.assertColumn(sort)"],
    ["an anchored pattern", "function assertName(c) { if (!/^[a-z_]+$/i.test(c)) throw new Error(); }", "assertName(sort)"],
    ["a check on a property of the argument", "function assertSort(q) { if (!COLUMNS.includes(q.sort)) throw new Error(); }", "assertSort(req.query)", "req.query.sort"],
    ["a boolean predicate in an early return", "function isColumn(c) { return COLUMNS.includes(c); }", "if (!isColumn(sort)) return"],
    ["a predicate with several returns", "function isColumn(c) { if (typeof c !== 'string') return false; if (!COLUMNS.includes(c)) return false; return true; }", "if (!isColumn(sort)) return"],
    ["an arrow predicate in a condition", "const isColumn = (c) => COLUMNS.includes(c);", "if (isColumn(sort)) { return db.query(`SELECT * FROM t ORDER BY ${sort}`); } else return"],
    ["a check that calls another check", "function isColumn(c) { return COLUMNS.includes(c); }\nfunction assertColumn(c) { if (!isColumn(c)) throw new Error(); }", "assertColumn(sort)"],
  ])("removes the finding after %s", (_name, declaration, check, use = "sort") => {
    expect(analyze(lines(COLUMNS, declaration, handler(check, use)))).toEqual([]);
  });

  it.each([
    ["a block list", "function assertSafe(c) { if (c.includes(';')) throw new Error(); }", "assertSafe(sort)"],
    ["a length check", "function assertShort(c) { if (c.length > 20) throw new Error(); }", "assertShort(sort)"],
    ["a pattern without anchors", "function assertName(c) { if (!/[a-z]+/.test(c)) throw new Error(); }", "assertName(sort)"],
    ["a check that does not stop on failure", "function check(c) { if (!COLUMNS.includes(c)) console.warn('bad column'); }", "check(sort)"],
    ["a check that holds on only one path", "function check(c, strict) { if (strict && !COLUMNS.includes(c)) throw new Error(); }", "check(sort, req.query.strict)"],
    ["a check of a reassigned parameter", "function check(c) { c = c.trim(); if (!COLUMNS.includes(c)) throw new Error(); }", "check(sort)"],
    ["a check of another variable", "function assertColumn(c) { if (!COLUMNS.includes(c)) throw new Error(); }", "const other = 'id'; assertColumn(other)"],
    ["a check of a copy", "function assertColumn(c) { if (!COLUMNS.includes(c)) throw new Error(); }", "assertColumn(sort.trim())"],
    ["a predicate whose result is ignored", "function isColumn(c) { return COLUMNS.includes(c); }", "isColumn(sort)"],
    ["a predicate used the wrong way round", "function isColumn(c) { return COLUMNS.includes(c); }", "if (isColumn(sort)) return"],
    ["a predicate that proves nothing", "function isShort(c) { return c.length < 20; }", "if (!isShort(sort)) return"],
    ["no check at all", "", "void 0"],
  ])("still reports after %s", (_name, declaration, check) => {
    expect(analyze(lines(COLUMNS, declaration, handler(check)))).toHaveLength(1);
  });

  it("keeps the documented false positive away: assertColumn(col) before ORDER BY", () => {
    expect(analyze(lines(
      "const ALLOWED = new Set(['created_at', 'name']);",
      "function assertColumn(col: string): void {",
      "  if (!ALLOWED.has(col)) throw new BadRequestException(`unknown column ${col}`);",
      "}",
      "router.get('/users', async (req, res) => {",
      "  const { sort } = req.query;",
      "  assertColumn(sort);",
      "  res.json(await pool.query(`SELECT * FROM users ORDER BY ${sort}`));",
      "});",
    ))).toEqual([]);
  });
});

describe("SQL injection across functions: return taint", () => {
  const COLUMNS = "const COLUMNS = ['id', 'name'];";

  it.each([
    ["a wrapper that adds quotes", "function quote(x) { return `'${x}'`; }", "db.query('SELECT * FROM t WHERE n = ' + quote(req.query.n))", "quote:3"],
    ["a builder that returns SQL text", "function build(col) { return `SELECT * FROM t ORDER BY ${col}`; }", "db.query(build(req.query.sort))", "build:3"],
    ["a builder whose result is stored first", "function build(col) { return `SELECT * FROM t ORDER BY ${col}`; }", "{ const sql = build(req.query.sort); return db.query(sql); }", "build:3"],
    ["a builder that returns a query object", "const build = (n) => ({ text: `SELECT * FROM t WHERE n = '${n}'`, values: [] });", "db.query(build(req.query.n))", "build:3"],
    ["a normaliser that keeps the text", "function norm(x) { return x.trim().toLowerCase(); }", "db.query(`SELECT * FROM t WHERE n = '${norm(req.query.n)}'`)", "norm:3"],
    ["a function that reads the request itself", "", "{ const sortBy = () => req.query.sort; return db.query(`SELECT * FROM t ORDER BY ${sortBy()}`); }", "sortBy:3"],
    ["a recursive builder", "function build(x, n) { return n > 0 ? build(x, n - 1) : `SELECT * FROM t WHERE a = '${x}'`; }", "db.query(build(req.query.a, 2))", "build:3"],
  ])("reports what %s returns", (_name, declaration, body, step) => {
    const findings = analyze(lines(COLUMNS, declaration, `app.get('/x', (req) => ${body});`));
    expect(findings).toHaveLength(1);
    expect(chains(findings)[0]?.[0]).toBe(step);
  });

  it("names a recursive call once in the chain", () => {
    const findings = analyze(lines("function build(x, n) {", "  return n > 0 ? build(x, n - 1) : `SELECT * FROM t WHERE a = '${x}'`;", "}", "app.get('/x', (req) => db.query(build(req.query.a, 2)));"));
    expect(chains(findings)).toEqual([["build:4", "build:2"]]);
  });

  it.each([
    ["a number conversion", "function toId(x) { return parseInt(x, 10); }", "db.query(`SELECT * FROM t WHERE id = ${toId(req.query.id)}`)"],
    ["a pick from an allow-list", "function pick(c) { return COLUMNS.includes(c) ? c : 'id'; }", "db.query(`SELECT * FROM t ORDER BY ${pick(req.query.sort)}`)"],
    ["a constant", "function column(c) { return c === 'n' ? 'name' : 'id'; }", "db.query(`SELECT * FROM t ORDER BY ${column(req.query.sort)}`)"],
    ["a quoted name with doubled quotes", "function ident(n) { return '\"' + n.replace(/\"/g, '\"\"') + '\"'; }", "db.query(`SELECT * FROM t ORDER BY ${ident(req.query.sort)}`)"],
    ["a builder given a constant", "function build(col) { return `SELECT * FROM t ORDER BY ${col}`; }", "db.query(build('id'))"],
    ["a builder that binds the value", "function build(n) { return { text: 'SELECT * FROM t WHERE n = $1', values: [n] }; }", "db.query(build(req.query.n))"],
  ])("does not report what %s returns", (_name, declaration, body) => {
    expect(analyze(lines(COLUMNS, declaration, `app.get('/x', (req) => ${body});`))).toEqual([]);
  });

  it("still names a function that is not in the file", () => {
    expect(analyze("app.get('/x', (req) => db.query(`SELECT * FROM t WHERE n = '${clean(req.query.n)}'`));")[0]?.through).toBe("clean");
  });
});

describe("SQL injection across functions: forms of functions", () => {
  it.each([
    ["an arrow function in a const", "const find = (n) => db.query(`SELECT * FROM t WHERE n = '${n}'`);", "find(req.query.n)", "find:2"],
    ["a function expression in a const", "const find = function (n) { return db.query(`SELECT * FROM t WHERE n = '${n}'`); };", "find(req.query.n)", "find:2"],
    ["an exported function", "export function find(n) { return db.query(`SELECT * FROM t WHERE n = '${n}'`); }", "find(req.query.n)", "find:2"],
    ["an exported arrow function", "export const find = async (n) => db.query(`SELECT * FROM t WHERE n = '${n}'`);", "await find(req.query.n)", "find:2"],
    ["a default export", "export default function find(n) { return db.query(`SELECT * FROM t WHERE n = '${n}'`); }", "find(req.query.n)", "find:2"],
    ["a method of an object literal", "const repo = { find(n) { return db.query(`SELECT * FROM t WHERE n = '${n}'`); } };", "repo.find(req.query.n)", "repo.find:2"],
    ["an arrow property of an object literal", "const repo = { find: (n) => db.query(`SELECT * FROM t WHERE n = '${n}'`) };", "repo.find(req.query.n)", "repo.find:2"],
    ["a static method", "class Repo { static find(n) { return db.query(`SELECT * FROM t WHERE n = '${n}'`); } }", "Repo.find(req.query.n)", "Repo.find:2"],
    ["a method of an instance", "class Repo { find(n) { return db.query(`SELECT * FROM t WHERE n = '${n}'`); } }", "new Repo().find(req.query.n)", "Repo.find:2"],
    ["a method of an instance in a variable", "class Repo { find(n) { return db.query(`SELECT * FROM t WHERE n = '${n}'`); } }\nconst repo = new Repo();", "repo.find(req.query.n)", "Repo.find:3"],
    ["an inherited method", "class Base { find(n) { return db.query(`SELECT * FROM t WHERE n = '${n}'`); } }\nclass Repo extends Base {}\nconst repo = new Repo();", "repo.find(req.query.n)", "Base.find:4"],
  ])("follows %s", (_name, declaration, call, step) => {
    const findings = analyze(lines(declaration, `app.get('/x', async (req) => ${call});`));
    expect(findings).toHaveLength(1);
    expect(chains(findings)).toEqual([[step]]);
  });

  it("follows this.method() inside a class, also from an arrow function", () => {
    const findings = analyze(lines(
      "class Controller {",
      "  list(req) { return this.find(req.query.n); }",
      "  later(req) { return [1].map(() => this.find(req.body.n)); }",
      "  find(n) { return db.query(`SELECT * FROM t WHERE n = '${n}'`); }",
      "}",
    ));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.line).toBe(4);
  });

  it("follows a NestJS service in a field or a constructor parameter of the controller", () => {
    const service = lines(
      "class UsersService {",
      "  constructor(private readonly dataSource: DataSource) {}",
      "  find(name: string) { return this.dataSource.query(`SELECT * FROM users WHERE name = '${name}'`); }",
      "}",
    );
    const byConstructor = analyze(lines(
      service,
      "@Controller('users')",
      "class UsersController {",
      "  constructor(private readonly users: UsersService) {}",
      "  @Get() list(@Query('name') name: string) { return this.users.find(name); }",
      "}",
    ));
    expect(byConstructor).toHaveLength(1);
    expect(chains(byConstructor)).toEqual([["UsersService.find:8"]]);
    const byField = analyze(lines(service, "class C {", "  private users = new UsersService(ds);", "  @Get() list(@Query('name') name: string) { return this.users.find(name); }", "}"));
    expect(byField).toHaveLength(1);
  });

  it("does not follow a name that another variable shadows, nor this in a plain function", () => {
    const declaration = "function find(n) { return db.query(`SELECT * FROM t WHERE n = '${n}'`); }";
    expect(analyze(lines(declaration, "app.get('/x', (req, find) => find(req.query.n));"))).toEqual([]);
    expect(analyze(lines("class C {", "  find(n) { return db.query(`SELECT * FROM t WHERE n = '${n}'`); }", "  list(req) { return [1].map(function () { return this.find(req.query.n); }); }", "}"))).toEqual([]);
  });
});

describe("SQL injection across functions: recursion and cost", () => {
  it("summarises a recursive function", () => {
    const findings = analyze(lines(
      "function walk(text, depth) {",
      "  if (depth > 0) return walk(text, depth - 1);",
      "  return db.query(`SELECT * FROM t WHERE n = '${text}'`);",
      "}",
      "app.get('/x', (req) => walk(req.query.n, 3));",
    ));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.line).toBe(3);
  });

  it("summarises functions that call each other, where the SQL call is only reached around the cycle", () => {
    const code = lines(
      "function even(text, n) { return n === 0 ? db.query(`SELECT '${text}'`) : odd(text, n - 1); }",
      "function odd(text, n) { return even(text, n - 1); }",
      "app.get('/x', (req) => odd(req.query.n, 3));",
    );
    const result = analyzeSqlInjection(ts, code, "a.ts");
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.line).toBe(1);
    expect(result.complete).toBe(true);
  });

  it("marks the file incomplete when a recursive group does not settle within the rounds allowed", () => {
    const code = lines(
      "function a(x, n) { return n ? b(x, n) : 0; }",
      "function b(x, n) { return n ? a(x, n) : db.query(`SELECT '${x}'`); }",
      "app.get('/x', (req) => a(req.query.n, 1));",
    );
    expect(analyzeSqlInjection(ts, code, "a.ts").complete).toBe(true);
    expect(analyzeSqlInjection(ts, code, "a.ts", { maxRounds: 1 }).complete).toBe(false);
  });

  it("settles a recursive function that wraps its own result in an object", () => {
    const code = lines(
      "function copy(v) { return { text: `'${v.text}'`, elements: v.next === undefined ? undefined : copy(v.next), props: [v.extra] }; }",
      "app.get('/x', (req) => db.query('SELECT * FROM t WHERE n = ' + copy(req.body).text));",
    );
    expect(analyzeSqlInjection(ts, code, "a.ts")).toMatchObject({ complete: true, findings: [{ line: 2 }] });
  });

  it("charges a summary for its own work, not for the functions it calls", () => {
    const helpers = Array.from({ length: 20 }, (_unused, index) => `function h${index}(x) {\n${Array.from({ length: 150 }, (_u, line) => `  let v${line} = x + ${line};`).join("\n")}\n  return x;\n}`);
    const calls = Array.from({ length: 20 }, (_unused, index) => `h${index}(x)`).join(" + ");
    const code = lines(...helpers, `function all(x) { return db.query(\`SELECT '\${${calls}}'\`); }`, "app.get('/x', (req) => all(req.query.n));");
    const sqlLine = code.split("\n").length - 1;
    expect(analyzeSqlInjection(ts, code, "a.ts", { maxSummarySteps: 3_000 })).toMatchObject({ complete: true, findings: [{ line: sqlLine }] });
  });

  it("gives up a chain deeper than the limit and says so", () => {
    const chain = Array.from({ length: 24 }, (_unused, index) => `function f${index}(x) { return f${index + 1}(x); }`);
    const code = lines(...chain, "function f24(x) { return db.query(`SELECT '${x}'`); }", "app.get('/x', (req) => f0(req.query.n));");
    expect(analyzeSqlInjection(ts, code, "a.ts").complete).toBe(false);
    expect(analyzeSqlInjection(ts, code, "a.ts", { maxDepth: 30 })).toMatchObject({ complete: true, findings: [{ line: 25 }] });
  });

  it("gives up a function that costs more than its budget, marks the file, and treats the call as unknown", () => {
    const body = Array.from({ length: 2_000 }, (_unused, index) => `  let v${index} = x + ${index};`).join("\n");
    const code = lines(`function heavy(x) {\n${body}\n  return db.query(\`SELECT '\${x}'\`);\n}`, "app.get('/x', (req) => heavy(req.query.n));");
    expect(analyzeSqlInjection(ts, code, "a.ts").complete).toBe(true);
    const limited = analyzeSqlInjection(ts, code, "a.ts", { maxSummarySteps: 1_000 });
    expect(limited.complete).toBe(false);
    expect(limited.findings).toEqual([]);
  });

  it("finishes a file with many functions that call each other quickly", () => {
    const count = 300;
    const functions = Array.from({ length: count }, (_unused, index) => `function g${index}(x) { g${(index * 7 + 1) % count}(x); return g${(index * 13 + 5) % count}(x); }`);
    const started = Date.now();
    const result = analyzeSqlInjection(ts, lines(...functions, "app.get('/x', (req) => g0(req.query.n));", "db.query('SELECT 1');"), "a.ts");
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(result.findings).toEqual([]);
  });
});
