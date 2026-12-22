---
title: SQL injection analysis
type: reference
created: 2026-12-19
updated: 2026-12-19
verified_at: 185e41e
sources:
  - code: src/core/sql-injection-guard.ts
  - code: src/core/sql-injection/analyzer.ts
  - code: src/core/sql-injection/catalog.ts
  - code: src/core/sql-injection/conditions.ts
  - code: src/core/sql-injection/safe-regex.ts
  - code: src/cli/sarif.ts
---

# SQL injection analysis

`sql-injection-guard` follows request input through a function until it becomes part of a SQL statement (`SEC_SQL_INJECTION`, CWE-89). It is **opt-in**: it runs only when it is named.

```bash
muraqib audit --modules sql-injection-guard
muraqib audit --modules sql-injection-guard --format sarif -o results.sarif
```

Every finding is a `warning`. The message names the expression that read the input, its line and the variables on the way, never the query. Silence one with `muraqib-ignore-security` on its line or the line above.

## How it differs from `SEC_SQL_CONCAT`

`SEC_SQL_CONCAT` ([[guards]]) is a lexical check of one call and is unchanged. It sees `db.query("... " + req.query.id)` but not a query that is built first and run later, and it does not know whether a value was checked. Both can report the same line when both guards run.

## How it works

1. **Parse.** The file is parsed with the TypeScript compiler, syntax only, for `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.mts` and `.cts`. The compiler is loaded only when a file contains words that make a finding possible.
2. **Sources.** `req.query`, `req.body`, `req.params`, headers, cookies, the URL and uploaded file names of Express, Koa, Fastify, Hono and Next.js request objects; NestJS `@Query`, `@Param`, `@Body`, `@Headers`, `@Cookies`, `@UploadedFile`, `@Req`.
3. **Propagation.** Variables, `+` and `+=`, template literals, destructuring, arrays (`push`, `map`, `join`, `reduce`), object properties, branches, loops, `switch`, `try`, inline callbacks, string methods, `JSON.parse` and schema `parse` calls.
4. **Sinks.** `query`, `execute`, `raw`, `exec`, `prepare`, `run`, `all`, `get`, `each`, `$queryRawUnsafe`, `$executeRawUnsafe`, Knex `*Raw` methods, `sequelize.literal`, `Prisma.raw`, `sql.raw`, `sql.unsafe` and TypeORM query builder conditions. A method with a common name counts only when its text looks like SQL or its receiver is a database handle.

## What makes a value safe

| Pattern | Why |
|---|---|
| `query("... $1", [id])`, `?`, `:name`, `` sql`...` ``, `` prisma.$queryRaw`...` `` | The value is bound and never becomes SQL text |
| `if (!ALLOWED.includes(col)) return;`, `Set.has`, `in`, `MAP[key]`, `===` with a constant, `switch` | The text is one of a fixed set, where the check holds |
| `Number(x)`, `parseInt(x)`, `+x`, `typeof x === "number"`, `isNaN(x)` with an early return | The result is a number; only the converted value is safe, not the original text |
| `/^[a-z_]+$/i.test(x)`, `x.replace(/[^a-z0-9_]/gi, "")` | Anchored, and only letters, digits, `_` and `.` |
| `/^[\w .#-]+$/.test(x)` and then `'${x}'` | No quote and no backslash: safe between quotes, still reported outside them |
| `'"' + name.replace(/"/g, '""') + '"'` | The standard way to quote a name; only between the same quotes |

Not accepted: a block list (`if (x.includes(";"))`), a length or truthiness check, a pattern without anchors, doubling `'` by hand (MySQL also reads `\'` as a quote), or `isNaN(parseInt(x))` (`parseInt("1; DROP")` is 1).

A table or column name cannot be a bound parameter, so a values array next to `ORDER BY ${req.query.sort}` does not protect it.

## Examples

Reported:

```js
const sql = `SELECT * FROM users WHERE name = '${req.query.name}'`;
await db.query(sql);
```

Not reported:

```js
const column = COLUMNS.includes(req.query.sort) ? req.query.sort : "id";
await db.query(`SELECT * FROM users WHERE name = $1 ORDER BY ${column}`, [req.query.name]);
```

Known false positive: a check inside a function that is called by name (`assertColumn(col)`) is not seen. Known false negative: input that is stored in the database by one request and read into a query by another.

## Limits

- **One function at a time.** A function called by name is not followed, in the same file or another one. Its result counts as request input when an argument is, and the message names it. A plain parameter is never a source, so a repository method that receives request input from a controller is not reported.
- **Stored input** (second-order injection) is not followed: rows read from a database are trusted.
- **No types.** Request and database objects are recognised by name, type annotation, decorator, route registration or constructor.
- **Placeholders are not counted.** A query with `$2` and one value is a bug, but not an injection, and is not reported.
- **Allow-lists are trusted.** A list is accepted when request input did not build it; its content is not checked.
- A file too complex to analyse completely is counted in the module's message.

## Benchmark

Measured with [BenchProctor](https://github.com/TheAuditorTool/BenchProctor) 2026.12.15 (commit `5446221`), its official `score_standalone.py` 3.0.0 and its JavaScript and TypeScript suites (Express, Koa, NestJS, current and legacy): 280 SQL injection cases, half of them safe.

The cases were split before the analysis was written: 198 for development and 82 held out, balanced by suite and label, with similar cases (token 4-gram similarity of 0.6 or more) on the same side. Held-out source code was not read.

| Cases | Check | TP | FP | FN | TN | Precision | Recall | F1 | False positive rate |
|---|---|---|---|---|---|---|---|---|---|
| Development (198) | `SEC_SQL_CONCAT` | 38 | 11 | 61 | 88 | 77.6% | 38.4% | 51.4% | 11.1% |
| Development (198) | `SEC_SQL_INJECTION` | 95 | 0 | 4 | 99 | 100% | 96.0% | 97.9% | 0% |
| Held out (82) | `SEC_SQL_CONCAT` | 12 | 7 | 29 | 34 | 63.2% | 29.3% | 40.0% | 17.1% |
| Held out (82) | `SEC_SQL_INJECTION` | 37 | 0 | 4 | 41 | 100% | 90.2% | 94.9% | 0% |

How to read these numbers:

- The development result was reached after studying the errors on those cases, so it is optimistic. The first run, before that, had 81.1% precision, 86.9% recall and a 20.2% false positive rate.
- The held-out cases were scored once. They come from the same generator as the development cases and share its style, so they show that the rules are not tied to single cases, not how the guard does on real projects. With 41 safe cases, 0 false positives still allows a true rate of up to about 7% (95% confidence).
- A case counts as found when its file has a finding with CWE-89; the line is not compared.
- Three of the four missed development cases read stored input; the fourth fills an array inside a callback that is passed by name.
- Precision on real projects has not been measured.
