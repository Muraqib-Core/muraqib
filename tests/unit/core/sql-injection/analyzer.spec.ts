import ts from "typescript";
import { describe, expect, it } from "vitest";
import { analyzeSqlInjection } from "../../../../src/core/sql-injection/analyzer.js";
import type { SqlInjectionFinding } from "../../../../src/core/sql-injection/types.js";

const analyze = (code: string, file = "src/a.ts"): SqlInjectionFinding[] => analyzeSqlInjection(ts, code, file).findings;
/** Findings of statements written inside an Express handler. */
const inHandler = (body: string, before = ""): SqlInjectionFinding[] => analyze(`${before}\napp.get("/x", async (req, res) => {\n${body}\n});`);

describe("SQL injection: request input in SQL text is reported", () => {
  it.each([
    ["a template in the call", "await db.query(`SELECT * FROM t WHERE id = ${req.params.id}`);"],
    ["a concatenation in the call", "await db.query('SELECT * FROM t WHERE n = \\'' + req.query.name + '\\'');"],
    ["a query built first and run later", "const sql = `SELECT * FROM t WHERE id = ${req.query.id}`;\nawait db.query(sql);"],
    ["several variables", "const a = req.query.id;\nconst b = a;\nconst c = 'SELECT * FROM t WHERE id = ' + b;\nawait db.query(c);"],
    ["destructuring", "const { id } = req.params;\nawait db.query(`SELECT * FROM t WHERE id = ${id}`);"],
    ["nested destructuring with a rename and a default", "const { body: { name: n = 'x' } } = req;\nawait db.query(`SELECT * FROM t WHERE id = '${n}'`);"],
    ["let and +=", "let sql = 'SELECT * FROM t WHERE 1 = 1';\nif (req.query.a) sql += ` AND a = '${req.query.a}'`;\nawait db.query(sql);"],
    ["a value assigned in one branch", "let col = 'id';\nif (req.query.sort) { col = req.query.sort; }\nawait db.query(`SELECT * FROM t ORDER BY ${col}`);"],
    ["a conditional expression", "const col = req.query.s ? req.query.s : 'id';\nawait db.query(`SELECT * FROM t ORDER BY ${col}`);"],
    ["a default with ||", "const col = req.query.s || 'id';\nawait db.query(`SELECT * FROM t ORDER BY ${col}`);"],
    ["conditions collected in an array", "const w = [];\nw.push(`name = '${req.query.n}'`);\nawait db.query('SELECT * FROM t WHERE ' + w.join(' AND '));"],
    ["conditions collected in a loop", "let sql = 'SELECT * FROM t WHERE 1=1';\nfor (const [k, v] of Object.entries(req.query)) { sql += ` AND ${k} = '${v}'`; }\nawait db.query(sql);"],
    ["map and join", "await db.query(`SELECT * FROM t WHERE id IN (${req.body.ids.map((i) => `'${i}'`).join(',')})`);"],
    ["headers", "await db.query(`SELECT * FROM t WHERE k = '${req.headers['x-key']}'`);"],
    ["req.get()", "await db.query(`SELECT * FROM t WHERE k = '${req.get('x-key')}'`);"],
    ["cookies", "await db.query(`SELECT * FROM t WHERE s = '${req.cookies.sid}'`);"],
    ["string methods", "await db.query(`SELECT * FROM t WHERE s = '${String(req.query.s).trim().toLowerCase()}'`);"],
    ["escaping quotes by hand", "const s = req.query.s.replace(/'/g, \"''\");\nawait db.query(`SELECT * FROM t WHERE id = ${s}`);"],
    ["a query object", "await db.query({ text: `SELECT * FROM t WHERE id = ${req.query.id}`, values: [] });"],
    ["an interpolation next to a bound value", "await db.query(`SELECT * FROM ${req.query.table} WHERE id = $1`, [req.query.id]);"],
    ["a filled-in template", "await db.query(\"SELECT * FROM t WHERE a = '%s'\".replace('%s', req.query.a));"],
    ["inside try", "let rows;\ntry { const q = 'DELETE FROM t WHERE id = ' + req.body.id; rows = await db.query(q); } catch (e) { res.status(500).end(); }"],
    ["inside a nested callback", "const q = 'SELECT * FROM t WHERE id = ' + req.query.id;\npool.connect((err, client) => { client.query(q, () => {}); });"],
    ["a whole statement from the request", "await db.query(req.body.sql);"],
    ["a type argument on the call", "await db.query<Row>(`SELECT * FROM t WHERE id = ${req.query.id}`);"],
    ["optional chaining", "await db?.query(`SELECT * FROM t WHERE id = ${req.query?.id}`);"],
    ["JSON.parse of a parameter", "const f = JSON.parse(req.query.filter);\nawait db.query(`SELECT * FROM t WHERE id = ${f.id}`);"],
    ["schema validation that keeps text", "const { name } = schema.parse(req.body);\nawait db.query(`SELECT * FROM t WHERE n = '${name}'`);"],
  ])("%s", (_name, body) => {
    expect(inHandler(body)).toHaveLength(1);
  });

  it.each([
    ["pg / mysql2 / TypeORM query", "db.query(`SELECT 1 WHERE a = ${x}`)"],
    ["mysql2 execute", "conn.execute(`SELECT 1 WHERE a = ${x}`)"],
    ["knex.raw", "knex.raw(`SELECT 1 WHERE a = ${x}`)"],
    ["knex whereRaw", "knex('t').whereRaw(`a = ${x}`)"],
    ["knex orderByRaw", "knex('t').orderByRaw(x)"],
    ["sequelize.literal", "User.findAll({ order: sequelize.literal(x) })"],
    ["prisma.$queryRawUnsafe", "prisma.$queryRawUnsafe(`SELECT 1 WHERE a = ${x}`)"],
    ["prisma.$executeRawUnsafe", "prisma.$executeRawUnsafe('DELETE FROM t WHERE a = ' + x)"],
    ["Prisma.raw in a tagged template", "prisma.$queryRaw`SELECT * FROM t ORDER BY ${Prisma.raw(x)}`"],
    ["drizzle sql.raw", "db.execute(sql.raw(`SELECT 1 WHERE a = ${x}`))"],
    ["postgres.js sql.unsafe", "sql.unsafe(`SELECT 1 WHERE a = ${x}`)"],
    ["better-sqlite3 prepare", "sqlite.prepare(`SELECT 1 WHERE a = ${x}`).all()"],
    ["sqlite3 get", "store.get(`SELECT 1 WHERE a = ${x}`, () => {})"],
    ["TypeORM where", "repo.createQueryBuilder('u').where(`u.a = '${x}'`).getMany()"],
    ["TypeORM orderBy", "repo.createQueryBuilder('u').orderBy(x).getMany()"],
    ["a query function", "query(`SELECT 1 WHERE a = ${x}`)"],
  ])("sink: %s", (_name, call) => {
    expect(inHandler(`const x = req.query.x;\nawait ${call};`)).toHaveLength(1);
  });

  it.each([
    ["Koa context", "router.get('/x', async (ctx) => { await db.query(`SELECT 1 WHERE a = ${ctx.query.a}`); });"],
    ["Koa request body", "router.post('/x', async (ctx) => { const { a } = ctx.request.body; await db.query(`SELECT 1 WHERE a = ${a}`); });"],
    ["Koa destructured context property", "router.get('/x', async (ctx) => { const { id } = ctx.params; await db.query(`SELECT 1 WHERE a = ${id}`); });"],
    ["Hono", "app.get('/x', async (c) => { await db.query(`SELECT 1 WHERE a = ${c.req.query('a')}`); });"],
    ["Fastify with another name", "fastify.get('/x', async (rq, reply) => { await db.query(`SELECT 1 WHERE a = ${rq.query.a}`); });"],
    ["Next.js route handler", "export async function POST(request: Request) { const { a } = await request.json(); await db.query(`SELECT 1 WHERE a = ${a}`); }"],
    ["Next.js URL", "export async function GET(request: Request) { const { searchParams } = new URL(request.url); await db.query(`SELECT 1 WHERE a = '${searchParams.get('a')}'`); }"],
    ["server action", "export async function save(formData: FormData) { const a = formData.get('a'); await db.query(`SELECT 1 WHERE a = '${a}'`); }"],
    ["Nest query parameter", "class C { @Get() list(@Query('a') a: string) { return this.db.query(`SELECT 1 WHERE a = '${a}'`); } }"],
    ["Nest body", "class C { @Post() add(@Body() dto: Dto) { const q = `SELECT 1 WHERE a = '${dto.a}'`; return this.db.query(q); } }"],
    ["Nest parameter typed number but not converted", "class C { @Get() one(@Param('id') id: number) { return this.db.query(`SELECT 1 WHERE a = ${id}`); } }"],
    ["Nest request", "class C { @Get() one(@Req() r) { return this.db.query(`SELECT 1 WHERE a = ${r.query.a}`); } }"],
    ["raw Node body", "http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { db.query(`SELECT 1 WHERE a = ${b}`); }); });"],
    ["named handler", "async function show(req, res) { await db.query(`SELECT 1 WHERE a = ${req.params.id}`); }"],
  ])("source: %s", (_name, code) => {
    expect(analyze(code)).toHaveLength(1);
  });

  it("names the source, its line and the variables on the way, never the query", () => {
    const [finding] = inHandler("const raw = req.query.id;\nconst sql = `SELECT secret FROM t WHERE id = ${raw}`;\n\nawait db.query(sql);");
    expect(finding).toEqual({ line: 6, sink: "query", use: "database", source: "req.query.id", sourceLine: 3, via: ["raw", "sql"] });
  });

  it("gives one finding per call, also in a loop, and one line number for CRLF files", () => {
    const code = "app.get('/x', (req) => {\n  for (const a of req.body.list) {\n    db.query('SELECT 1 WHERE a = ' + a);\n  }\n});";
    expect(analyze(code).map((f) => f.line)).toEqual([3]);
    expect(analyze(code.replace(/\n/g, "\r\n")).map((f) => f.line)).toEqual([3]);
  });

  it.each(["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"])("works in a .%s file", (extension) => {
    expect(analyze("function h(req) { db.query('SELECT 1 WHERE a = ' + req.query.a); }", `src/a.${extension}`)).toHaveLength(1);
  });
});

describe("SQL injection: parameterized queries are not reported", () => {
  it.each([
    ["$1", "await db.query('SELECT * FROM t WHERE id = $1', [req.params.id]);"],
    ["?", "await conn.execute('SELECT * FROM t WHERE id = ?', [req.params.id]);"],
    ["named replacements", "await sequelize.query('SELECT * FROM t WHERE id = :id', { replacements: { id: req.params.id } });"],
    ["a query object", "await db.query({ text: 'SELECT * FROM t WHERE id = $1', values: [req.params.id] });"],
    ["a query object in a variable", "const q = { text: 'SELECT * FROM t WHERE id = $1', values: [req.params.id] };\nawait db.query(q);"],
    ["sql tagged template", "await db.execute(sql`SELECT * FROM t WHERE id = ${req.params.id}`);"],
    ["prisma.$queryRaw", "await prisma.$queryRaw`SELECT * FROM t WHERE id = ${req.params.id}`;"],
    ["Prisma.sql", "await prisma.$queryRaw(Prisma.sql`SELECT * FROM t WHERE id = ${req.params.id}`);"],
    ["prepared statement", "db.prepare('SELECT * FROM t WHERE id = ?').get(req.params.id);"],
    ["knex bindings", "await knex.raw('SELECT * FROM t WHERE id = ?', [req.params.id]);"],
    ["knex where", "await knex('t').where('id', req.params.id);"],
    ["TypeORM parameters", "await repo.createQueryBuilder('u').where('u.id = :id', { id: req.params.id }).getOne();"],
    ["a generated placeholder list", "const ids = req.body.ids;\nawait db.query(`SELECT * FROM t WHERE id IN (${ids.map(() => '?').join(',')})`, ids);"],
    ["numbered placeholders", "const ids = req.body.ids;\nawait db.query(`SELECT * FROM t WHERE id IN (${ids.map((_, i) => `$${i + 1}`).join(',')})`, ids);"],
    ["a dynamic filter with bound values", "const where = [];\nconst args = [];\nif (req.query.a) { args.push(req.query.a); where.push(`a = $${args.length}`); }\nawait db.query('SELECT * FROM t WHERE ' + where.join(' AND '), args);"],
    ["the result of a parameterized query", "const { rows } = await db.query('SELECT n FROM t WHERE id = $1', [req.params.id]);\nawait db.query(`SELECT * FROM t WHERE n = '${rows[0].n}'`);"],
  ])("%s", (_name, body) => {
    expect(inHandler(body)).toEqual([]);
  });
});

describe("SQL injection: dynamic identifiers", () => {
  const COLUMNS = "const COLUMNS = ['id', 'name'];\nconst COLUMN_SET = new Set(['id', 'name']);\nconst COLUMN_MAP = { id: 'u.id', name: 'u.name' };";
  const order = "await db.query(`SELECT * FROM t ORDER BY ${col}`);";

  it.each([
    ["includes with an early return", `const col = req.query.s;\nif (!COLUMNS.includes(col)) return res.status(400).end();\n${order}`],
    ["includes around the query", `const col = req.query.s;\nif (COLUMNS.includes(col)) { ${order} }`],
    ["includes in a conditional", `const col = COLUMNS.includes(req.query.s) ? req.query.s : 'id';\n${order}`],
    ["Set.has with a throw", `const col = String(req.query.s);\nif (!COLUMN_SET.has(col)) { throw new Error('bad'); }\n${order}`],
    ["a check stored in a variable", `const col = req.query.s;\nconst ok = COLUMNS.includes(col);\nif (!ok) return;\n${order}`],
    ["indexOf", `const col = req.query.s;\nif (COLUMNS.indexOf(col) === -1) return;\n${order}`],
    ["a map lookup", `const col = COLUMN_MAP[req.query.s] || 'u.id';\n${order}`],
    ["a map lookup after hasOwn", `const key = req.query.s;\nif (!Object.hasOwn(COLUMN_MAP, key)) return;\nconst col = COLUMN_MAP[key];\n${order}`],
    ["in", `const col = req.query.s;\nif (!(col in COLUMN_MAP)) return;\n${order}`],
    ["find in the list", `const col = COLUMNS.find((c) => c === req.query.s) ?? 'id';\n${order}`],
    ["fixed direction", "const col = req.query.d === 'desc' ? 'DESC' : 'ASC';\nawait db.query(`SELECT * FROM t ORDER BY id ${col}`);"],
    ["comparison with literals", `const col = req.query.s;\nif (col !== 'id' && col !== 'name') return;\n${order}`],
    ["switch", "let col;\nswitch (req.query.s) { case 'name': col = 'name'; break; default: col = 'id'; }\nawait db.query(`SELECT * FROM t ORDER BY ${col}`);"],
    ["switch that uses the matched value", "const col = req.query.s;\nswitch (col) { case 'id': case 'name': await db.query(`SELECT * FROM t ORDER BY ${col}`); }"],
    ["an anchored pattern", `const col = req.query.s;\nif (!/^[a-z_]+$/i.test(col)) return;\n${order}`],
    ["characters stripped", `const col = req.query.s.replace(/[^a-zA-Z0-9_]/g, '');\n${order}`],
    ["a filtered list", "const cols = req.query.f.split(',').filter((c) => COLUMNS.includes(c));\nawait db.query(`SELECT ${cols.join(', ')} FROM t`);"],
    ["every", "const cols = req.body.f;\nif (!cols.every((c) => COLUMNS.includes(c))) return;\nawait db.query(`SELECT ${cols.join(', ')} FROM t`);"],
    ["escapeId", "const col = mysql.escapeId(req.query.s);\nawait db.query(`SELECT * FROM t ORDER BY ${col}`);"],
  ])("not reported after a check: %s", (_name, body) => {
    expect(inHandler(body, COLUMNS)).toEqual([]);
  });

  it.each([
    ["no check", `const col = req.query.s;\n${order}`],
    ["a bound value does not protect an identifier", "await db.query(`SELECT ${req.query.s} FROM t WHERE id = $1`, [1]);"],
    ["a check after the query", `const col = req.query.s;\n${order}\nif (!COLUMNS.includes(col)) return;`],
    ["a check that does not stop", `const col = req.query.s;\nif (!COLUMNS.includes(col)) { console.warn('odd'); }\n${order}`],
    ["a check of another variable", `const col = req.query.s;\nif (!COLUMNS.includes(req.query.t)) return;\n${order}`],
    ["a new value after the check", `let col = req.query.s;\nif (!COLUMNS.includes(col)) return;\ncol = req.query.t;\n${order}`],
    ["a stored check of an old value", `let col = req.query.s;\nconst ok = COLUMNS.includes(col);\ncol = req.query.t;\nif (!ok) return;\n${order}`],
    ["a list that comes from the request", `const col = req.query.s;\nif (!req.body.allowed.includes(col)) return;\n${order}`],
    ["a pattern without anchors", `const col = req.query.s;\nif (!/[a-z_]+/.test(col)) return;\n${order}`],
    ["a pattern that allows quotes", `const col = req.query.s;\nif (!/^[a-z' ]+$/.test(col)) return;\n${order}`],
    ["truthiness", `const col = req.query.s;\nif (!col) return;\n${order}`],
    ["a length check", `const col = req.query.s;\nif (col.length > 20) return;\n${order}`],
    ["one of two checks with ||", `const col = req.query.s;\nif (COLUMNS.includes(col) || req.query.force) { ${order} }`],
    ["a block list", `const col = req.query.s;\nif (col.includes(';')) return;\n${order}`],
  ])("reported: %s", (_name, body) => {
    expect(inHandler(body, COLUMNS)).toHaveLength(1);
  });
});

describe("SQL injection: where the value is placed", () => {
  const CHECKED = "const v = req.query.v;\nif (!/^[\\w .#-]+$/.test(v)) return;\n";
  const NAME = "const n = '\"' + String(req.query.n).replace(/\"/g, '\"\"') + '\"';\n";

  it.each([
    ["a quote-free text between quotes", `${CHECKED}await db.query("SELECT * FROM t WHERE n = '" + v + "'");`],
    ["a quote-free text in a quoted template", `${CHECKED}await db.query(\`SELECT * FROM t WHERE n = '\${v}' AND a = 1\`);`],
    ["a quote-free text inside a LIKE pattern", `${CHECKED}const p = \`%\${v}%\`;\nawait db.query(\`SELECT * FROM t WHERE n LIKE '\${p}'\`);`],
    ["a name with its quote doubled", `${NAME}await db.query(\`SELECT * FROM t ORDER BY \${n}\`);`],
    ["a backtick name with its quote doubled", "const n = '`' + req.query.n.replaceAll('`', '``') + '`';\nawait db.query('SELECT * FROM t ORDER BY ' + n);"],
  ])("not reported: %s", (_name, body) => {
    expect(inHandler(body)).toEqual([]);
  });

  it.each([
    ["a quote-free text without quotes around it", `${CHECKED}await db.query("SELECT * FROM t WHERE id = " + v);`],
    ["a quote-free text after the quotes are closed", `${CHECKED}await db.query("SELECT * FROM t WHERE n = 'x' AND id = " + v);`],
    ["an unchecked text between quotes", "await db.query(\"SELECT * FROM t WHERE n = '\" + req.query.v + \"'\");"],
    ["a doubled name quote in a string", "const v = req.query.v.replace(/\"/g, '\"\"');\nawait db.query(\"SELECT * FROM t WHERE n = '\" + v + \"'\");"],
    ["a doubled name quote without quotes around it", "const v = req.query.v.replace(/\"/g, '\"\"');\nawait db.query('SELECT * FROM t ORDER BY ' + v);"],
    ["a doubled string quote, which a MySQL backslash defeats", "const v = req.query.v.replace(/'/g, \"''\");\nawait db.query(\"SELECT * FROM t WHERE n = '\" + v + \"'\");"],
    ["only the first quote doubled", "const v = req.query.v.replace(/\"/, '\"\"');\nawait db.query('SELECT * FROM t ORDER BY \"' + v + '\"');"],
  ])("reported: %s", (_name, body) => {
    expect(inHandler(body)).toHaveLength(1);
  });
});

describe("SQL injection: database handles", () => {
  it.each([
    ["sequelize under another name", "const orm = new Sequelize('sqlite::memory:');\nawait U.findAll({ where: orm.literal(\"n = '\" + req.query.n + \"'\") });"],
    ["a connection taken from a pool", "const source = mysql.createPool({});\nconst link = await source.getConnection();\nawait link.query(req.body.statement);"],
  ])("recognises %s", (_name, body) => {
    expect(inHandler(body)).toHaveLength(1);
  });

  it("analyses a file whose only database word is $executeRawUnsafe", () => {
    expect(analyze("async function h(req) { await orm.$executeRawUnsafe(\"UPDATE t SET a = '\" + req.body.a + \"'\"); }")).toHaveLength(1);
  });
});

describe("SQL injection: numbers", () => {
  it.each([
    ["Number", "const id = Number(req.query.id);"],
    ["parseInt", "const id = parseInt(req.query.id, 10);"],
    ["Number.parseInt", "const id = Number.parseInt(req.query.id, 10);"],
    ["unary plus", "const id = +req.query.id;"],
    ["arithmetic", "const id = (req.query.page - 1) * 20;"],
    ["isNaN of the text", "const id = req.query.id;\nif (isNaN(id)) return;"],
    ["isNaN of Number()", "const id = req.query.id;\nif (Number.isNaN(Number(id))) return;"],
    ["digits only", "const id = req.query.id;\nif (!/^\\d+$/.test(id)) return;"],
    ["typeof", "const id = req.body.id;\nif (typeof id !== 'number') return;"],
    ["Number.isInteger", "const { id } = req.body;\nif (!Number.isInteger(id)) return;"],
  ])("not reported: %s", (_name, body) => {
    expect(inHandler(`${body}\nawait db.query(\`SELECT * FROM t WHERE id = \${id}\`);`)).toEqual([]);
  });

  it.each([
    ["the text is used, not the parsed number", "const n = parseInt(req.query.id, 10);\nconst id = req.query.id;"],
    ["parseInt accepts trailing text, so checking it proves nothing", "const id = req.query.id;\nif (isNaN(parseInt(id, 10))) return;"],
    ["Number.isNaN of a string is always false", "const id = req.query.id;\nif (Number.isNaN(id)) return;"],
    ["typeof string", "const id = req.body.id;\nif (typeof id !== 'string') return;"],
  ])("reported: %s", (_name, body) => {
    expect(inHandler(`${body}\nawait db.query(\`SELECT * FROM t WHERE id = \${id}\`);`)).toHaveLength(1);
  });

  it("accepts a Nest pipe that converts", () => {
    expect(analyze("class C { @Get() one(@Param('id', ParseIntPipe) id: number) { return this.db.query(`SELECT 1 WHERE a = ${id}`); } }")).toEqual([]);
    expect(analyze("class C { @Get() one(@Param('id', new ParseUUIDPipe()) id: string) { return this.db.query(`SELECT 1 WHERE a = '${id}'`); } }")).toEqual([]);
  });
});

describe("SQL injection: other code is not reported", () => {
  it.each([
    ["constants only", "const T = 'users';\nconst sql = `SELECT * FROM ${T}`;\nawait db.query(sql);"],
    ["a variable overwritten with a constant", "let id = req.query.id;\nid = '1';\nawait db.query(`SELECT * FROM t WHERE id = ${id}`);"],
    ["the authenticated user", "await db.query(`SELECT * FROM t WHERE id = ${req.user.id}`);"],
    ["a cache key", "cache.get(`user:${req.params.id}`);"],
    ["an outgoing request", "await axios.get(`/users/${req.params.id}`);"],
    ["a search client", "await search.query({ term: req.query.q });"],
    ["a regular expression", "/select (.*)/.exec(req.query.q);"],
    ["a response", "res.json({ sql: `SELECT ${req.query.a} FROM t` });"],
    ["Firestore where", "await col.where('name', '==', req.query.n).get();"],
  ])("%s", (_name, body) => {
    expect(inHandler(body)).toEqual([]);
  });

  it("does not follow plain parameters: the caller is not known", () => {
    expect(analyze("async function find(name) { return db.query(`SELECT * FROM t WHERE n = '${name}'`); }")).toEqual([]);
  });

  it("does not read comments or strings as code", () => {
    expect(inHandler("// db.query(`SELECT * FROM t WHERE id = ${req.query.id}`)\nconst s = 'db.query(`SELECT ${req.query.id}`)';")).toEqual([]);
  });
});

describe("SQL injection: control flow", () => {
  it.each([
    ["a check inside a loop body", "for (const c of req.body.cols) { if (!['a'].includes(c)) continue; await db.query(`SELECT ${c} FROM t`); }", 0],
    ["no check inside a loop body", "for (const c of req.body.cols) { await db.query(`SELECT ${c} FROM t`); }", 1],
    ["a value kept past a break", "let c = 'id';\nwhile (true) { c = req.query.c; break; }\nawait db.query(`SELECT ${c} FROM t`);", 1],
    ["a value set in catch", "let c = 'id';\ntry { work(); } catch { c = req.query.c; }\nawait db.query(`SELECT ${c} FROM t`);", 1],
    ["a catch that returns", "const c = req.query.c;\ntry { if (!['a'].includes(c)) throw new Error(); } catch { return; }\nawait db.query(`SELECT ${c} FROM t`);", 0],
    ["finally", "let c = req.query.c;\ntry { work(); } finally { c = 'id'; }\nawait db.query(`SELECT ${c} FROM t`);", 0],
    ["a for loop that builds text", "let q = 'SELECT * FROM t WHERE 1=1';\nfor (let i = 0; i < req.body.f.length; i++) { q += ' AND ' + req.body.f[i]; }\nawait db.query(q);", 1],
    ["do while", "let q = 'SELECT ';\ndo { q += req.query.c; } while (more());\nawait db.query(q + ' FROM t');", 1],
    ["a switch fall-through", "let c = 'id';\nswitch (kind) { case 1: c = req.query.c; default: }\nawait db.query(`SELECT ${c} FROM t`);", 1],
    ["reduce", "const q = req.body.f.reduce((s, f) => s + ` AND ${f}`, 'SELECT * FROM t WHERE 1=1');\nawait db.query(q);", 1],
    ["an immediately called function", "await (async () => { await db.query(`SELECT ${req.query.c} FROM t`); })();", 1],
    ["an assignment pattern", "let c;\n({ c } = req.query);\nawait db.query(`SELECT ${c} FROM t`);", 1],
    ["a property of an options object", "const o = {};\no.text = `SELECT ${req.query.c} FROM t`;\nawait db.query(o);", 1],
    ["a request property replaced by a number", "req.query.n = Number(req.query.n);\nawait db.query(`SELECT * FROM t LIMIT ${req.query.n}`);", 0],
  ])("%s", (_name, body, count) => {
    expect(inHandler(body)).toHaveLength(count);
  });

  it("sees module constants written after the handler and keeps shadowed names apart", () => {
    expect(analyze("app.get('/x', (req) => { const c = M[req.query.c]; db.query(`SELECT ${c} FROM t`); });\nconst M = { a: 'a' };")).toEqual([]);
    expect(inHandler("const c = 'id';\n{ const c = req.query.c; use(c); }\nawait db.query(`SELECT ${c} FROM t`);")).toEqual([]);
  });
});

describe("SQL injection: limits", () => {
  it("names a function that was not followed", () => {
    expect(inHandler("await db.query(`SELECT * FROM t WHERE n = '${clean(req.query.n)}'`);")[0]?.through).toBe("clean");
  });

  it("does not report the result of an unknown function as a statement", () => {
    expect(inHandler("await db.query(buildQuery(req.query));")).toEqual([]);
  });

  it("skips a file without the needed words before parsing", () => {
    expect(analyzeSqlInjection({} as typeof ts, "export const a = 1;", "a.ts")).toEqual({ findings: [], complete: true });
  });

  it("says when a file is too deep to finish, and tolerates syntax errors", () => {
    const deep = `app.get('/x', (req) => { db.query(${Array.from({ length: 60_000 }, () => "a").join("+")}); });`;
    expect(analyzeSqlInjection(ts, deep, "a.js").complete).toBe(false);
    expect(analyzeSqlInjection(ts, "app.get('/x', (req) => { db.query('SELECT ' + req.query.a", "a.js").complete).toBe(true);
  });
});
