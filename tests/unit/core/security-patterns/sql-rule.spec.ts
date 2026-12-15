import { describe, expect, it } from "vitest";
import { findSecurityPatterns } from "../../../../src/core/security-patterns/find-patterns.js";

/** Every name the samples interpolate is read from the request on the first line, so they all count as request input. */
const PREAMBLE = "const { id, name, token, email, msg, a, b, cond, sort, term, criteria, table, limit, ids, escapeLike } = req.query;\n";

const plain = (content: string, file = "src/a.ts"): number[] => findSecurityPatterns(content, file).filter((f) => f.code === "SEC_SQL_CONCAT").map((f) => f.line);
/** Lines of the findings in `content` when its names are request input (line numbers do not count the preamble). */
const lines = (content: string, file = "src/a.ts"): number[] => plain(PREAMBLE + content, file).map((line) => line - 1);

describe("SEC_SQL_CONCAT: what is reported", () => {
  it.each([
    ["pg query with a template", "pool.query(`SELECT * FROM users WHERE id = ${id}`);"],
    ["pg query with a concatenation", "pool.query('SELECT * FROM users WHERE name = \\'' + name + '\\'');"],
    ["a value after the literal", "client.query(\"SELECT * FROM users WHERE id = \" + id);"],
    ["a condition appended to the statement", "db.query('SELECT 1 WHERE ' + cond);"],
    ["mysql2 execute", "conn.execute(`DELETE FROM sessions WHERE token = '${token}'`);"],
    ["sequelize query", "sequelize.query(`UPDATE users SET name = '${name}' WHERE id = 1`);"],
    ["knex raw", "knex.raw(`SELECT * FROM users WHERE id = ${id}`);"],
    ["TypeORM query", "dataSource.query(`SELECT * FROM orders WHERE id = ${id}`);"],
    ["prisma $queryRawUnsafe", "prisma.$queryRawUnsafe(`SELECT * FROM \"User\" WHERE email = '${email}'`);"],
    ["prisma $executeRawUnsafe", "prisma.$executeRawUnsafe('DELETE FROM \"User\" WHERE id = ' + id);"],
    ["a member expression", "req.params.id; this.prisma.$queryRawUnsafe(`SELECT * FROM t WHERE a = ${req.params.id}`);"],
    ["a function call value", "db.query(`SELECT * FROM t WHERE a = ${escapeLike(term)}`);"],
    ["interpolated next to a placeholder", "pool.query(`SELECT * FROM o WHERE u = $1 ORDER BY ${sort} DESC`, [id]);"],
    ["INSERT", "db.query(`INSERT INTO logs (msg) VALUES ('${msg}')`);"],
    ["WITH", "db.query(`WITH x AS (SELECT 1) SELECT * FROM x WHERE a = ${a}`);"],
    ["DROP", "db.query(`DROP TABLE ${name}`);"],
    ["lower case sql", "db.query(`select * from t where id = ${id}`);"],
    ["a statement that starts on the next line", "db.query(`\n  SELECT *\n  FROM t\n  WHERE id = ${id}\n`);"],
    ["a call that carries request input", "db.query(`SELECT * FROM t WHERE a = ${normalize(req.query.a)}`);"],
    ["a form data value", "const id = formData.get('id');\ndb.query('DELETE FROM t WHERE id = ' + id);"],
    ["a Nest decorated parameter", "list(@Query('term') term2: string) {\n  return this.db.query(`SELECT * FROM t WHERE n = '${term2}'`);\n}"],
    ["a Nest body parameter", "create(@Body() dto: Dto, @Param('id') readonly id2: string) {\n  return this.db.query(`DELETE FROM t WHERE id = ${id2}`);\n}"],
    ["string concatenation of two non-constants", "db.query('SELECT * FROM t WHERE a = ' + a + ' AND b = ' + b);"],
  ])("%s", (_name, code) => {
    expect(lines(code)).toHaveLength(1);
  });

  it("gives the line of the call, also in a CRLF file", () => {
    const text = "const a = 1;\nawait pool.query(\n  `SELECT * FROM t WHERE id = ${id}`,\n  [],\n);\n";
    expect(lines(text)).toEqual([2]);
    expect(plain(`${PREAMBLE}${text}`.replace(/\n/g, "\r\n"))).toEqual([3]);
  });

  it.each(["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"])("works in a .%s file", (extension) => {
    expect(lines("db.query(`SELECT * FROM t WHERE id = ${id}`);", `src/a.${extension}`)).toEqual([1]);
  });
});

describe("SEC_SQL_CONCAT: what is not reported", () => {
  it.each([
    ["a parameterized query", "pool.query('SELECT * FROM users WHERE id = $1', [id]);"],
    ["a parameterized template with no interpolation", "pool.query(`SELECT * FROM users WHERE id = $1`, [id]);"],
    ["question-mark placeholders", "conn.execute('SELECT * FROM users WHERE id = ?', [id]);"],
    ["a tagged template", "sql`SELECT * FROM users WHERE id = ${id}`;"],
    ["a tagged template as the argument", "db.query(sql`SELECT * FROM users WHERE id = ${id}`);"],
    ["prisma $queryRaw tagged", "prisma.$queryRaw`SELECT * FROM users WHERE id = ${id}`;"],
    ["prisma $queryRaw with Prisma.sql", "prisma.$queryRaw(Prisma.sql`SELECT * FROM users WHERE id = ${id}`);"],
    ["a constant in CONSTANT_CASE", "pool.query(`SELECT * FROM ${USERS_TABLE}`);"],
    ["a constant declared in the file", "const table = 'users';\npool.query(`SELECT * FROM ${table}`);"],
    ["a number", "pool.query(`SELECT * FROM t LIMIT ${10}`);"],
    ["Number()", "pool.query(`SELECT * FROM t LIMIT ${Number(limit)}`);"],
    ["parseInt()", "pool.query(`SELECT * FROM t LIMIT ${parseInt(limit, 10)}`);"],
    ["arithmetic", "pool.query(`SELECT * FROM t LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`);"],
    ["an enum-like member", "pool.query(`SELECT * FROM ${Tables.users}`);"],
    ["a placeholder list", "const placeholders = ids.map(() => '?').join(',');\nconn.query(`SELECT * FROM t WHERE id IN (${placeholders})`, ids);"],
    ["an inline placeholder list", "pool.query(`SELECT * FROM t WHERE id IN (${ids.map((_, i) => '$' + (i + 1)).join(',')})`, ids);"],
    ["an escaped value", "pool.query(`SELECT * FROM t WHERE a = ${pool.escape(a)}`);"],
    ["a digest", "db.query(`SELECT * FROM users WHERE password = '${security.hash(req.body.password || '')}'`);"],
    ["a sha digest", "db.query(`SELECT * FROM users WHERE token = '${sha256(token)}'`);"],
    ["a nested sql fragment", "db.query(`SELECT * FROM t ${Prisma.sql`WHERE a = 1`}`);"],
    ["concatenated constants", "pool.query('SELECT * FROM ' + USERS_TABLE + ' LIMIT ' + 10);"],
    ["a statement held in a variable", "pool.query(statement);"],
    ["no SQL at the start", "app.raw(`<p>${name}</p>`);"],
    ["a URL", "client.query(`/api/users/${id}`);"],
    ["a command that is not SQL", "engine.execute(`${rule} applies`);"],
    ["knex raw with a function", "knex.raw('now()');"],
    ["an object argument", "request(app).get('/x').query({ page: 1 });"],
    ["a function that is not a method", "query(`SELECT * FROM t WHERE id = ${id}`);"],
    ["a comment", "// pool.query(`SELECT * FROM t WHERE id = ${id}`);"],
    ["a string", "const t = \"pool.query(`SELECT * FROM t WHERE id = ${id}`)\";"],
    ["the marker on the line", "pool.query(`TRUNCATE ${table}`); // muraqib-ignore-security"],
    ["the marker on the line above", "// muraqib-ignore-security\npool.query(`TRUNCATE ${table}`);"],
  ])("%s", (_name, code) => {
    expect(lines(code)).toEqual([]);
  });

  it("still reports a call whose name only starts like a digest helper", () => {
    expect(lines("db.query(`SELECT * FROM t WHERE a = ${hashtag.lookup(a)}`);")).toEqual([1]);
    expect(lines("db.query(`SELECT * FROM t WHERE a = ${hash(a) || b}`);")).toEqual([1]);
  });

  it.each([
    ["a function parameter", "async function find(name2) {\n  return db.query(`SELECT * FROM t WHERE n = '${name2}'`);\n}"],
    ["a value built from a function parameter", "function find(name2) {\n  const q = 'SELECT * FROM t WHERE n = ' + name2;\n  return db.query(q);\n}"],
    ["a database identifier from internal metadata", "db.query(`TRUNCATE TABLE ${this.escapePath(tableName2)}`);"],
    ["table and column names of a query builder", "this.query(`SELECT ${columns2.join(', ')} FROM ${tableName2} WHERE ${where2}`);"],
    ["an expression with braces", "db.query(`SELECT * FROM t WHERE a = ${JSON.stringify({ a2 })}`);"],
    ["a Nest parameter that is not a request decorator", "list(@Inject('X') dep: Dep, term2: string) {\n  return this.db.query(`SELECT * FROM t WHERE n = '${term2}'`);\n}"],
  ])("does not report %s (the caller is not followed)", (_name, code) => {
    expect(plain(code)).toEqual([]);
  });

  it("does not read JSX text as code", () => {
    expect(lines("export const A = () => <code>db.query(`SELECT * FROM t WHERE id = ${id}`)</code>;", "src/A.tsx")).toEqual([]);
  });

  it("never puts the query in the detail", () => {
    const [finding] = findSecurityPatterns("db.query(`SELECT secretcolumn FROM t WHERE id = ${req.params.id}`);", "a.js");
    expect(finding?.detail).toBe("the statement is built by interpolation of request input");
  });
});
