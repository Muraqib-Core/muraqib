---
title: SQL injection analysis
type: reference
created: 2026-12-19
updated: 2026-12-23
verified_at: ee14a3a
sources:
  - code: src/core/sql-injection-guard.ts
  - code: src/core/sql-injection/analyzer.ts
  - code: src/core/sql-injection/summaries.ts
  - code: src/core/sql-injection/catalog.ts
  - code: src/core/sql-injection/conditions.ts
  - code: src/core/sql-injection/safe-regex.ts
  - code: src/cli/sarif.ts
---

# SQL injection analysis

`sql-injection-guard` follows request input through the functions of a file until it becomes part of a SQL statement (`SEC_SQL_INJECTION`, CWE-89). It is **opt-in**: it runs only when it is named.

```bash
muraqib audit --modules sql-injection-guard
muraqib audit --modules sql-injection-guard --format sarif -o results.sarif
```

Every finding is an `error`, so it fails the audit; it is reported on the line of the SQL call. The message names the expression that read the input, its line, the variables on the way and, when the input went through functions of the file, the call chain (function names and call lines); never the query. Silence one with `muraqib-ignore-security` on its line or the line above.

```text
src/users.js:2 request input from `req.query` (line 6) becomes part of the SQL text of `query()`; call chain: `lookup()` (line 6) -> `UserRepository.findByName()` (line 5)
```

## How it differs from `SEC_SQL_CONCAT`

`SEC_SQL_CONCAT` ([[guards]]) is a lexical check of one call and is unchanged. It sees `db.query("... " + req.query.id)` but not a query that is built first and run later, and it does not know whether a value was checked. Both can report the same line when both guards run.

## How it works

1. **Parse.** The file is parsed with the TypeScript compiler, syntax only, for `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.mts` and `.cts`. The compiler is loaded only when a file contains words that make a finding possible.
2. **Sources.** `req.query`, `req.body`, `req.params`, headers, cookies, the URL and uploaded file names of Express, Koa, Fastify, Hono and Next.js request objects; NestJS `@Query`, `@Param`, `@Body`, `@Headers`, `@Cookies`, `@UploadedFile`, `@Req`.
3. **Propagation.** Variables, `+` and `+=`, template literals, destructuring, arrays (`push`, `map`, `join`, `reduce`), object properties, branches, loops, `switch`, `try`, inline callbacks, string methods, `JSON.parse` and schema `parse` calls.
4. **Sinks.** `query`, `execute`, `raw`, `exec`, `prepare`, `run`, `all`, `get`, `each`, `$queryRawUnsafe`, `$executeRawUnsafe`, Knex `*Raw` methods, `sequelize.literal`, `Prisma.raw`, `sql.raw`, `sql.unsafe` and TypeORM query builder conditions. A method with a common name counts only when its text looks like SQL or its receiver is a database handle.
5. **Functions of the same file.** A call to a function declared in the file is followed through a summary of that function, computed once:
   - which parameters reach a SQL call without a check that makes them safe (every such call is recorded);
   - which parameters it checks before it returns normally, throwing or returning early otherwise (`assertColumn(col)`), and what it proves when it returns true or false (`if (!isColumn(col)) return;`);
   - what it returns, with each parameter standing for the caller's argument (a builder that returns SQL text, a function that returns a number).

   It covers function declarations, arrow functions and function expressions held in a `const`, exported and default-exported functions, methods called through `this`, an instance made with `new`, a field initialised with `new` or typed with a class of the file, a constructor parameter property (`constructor(private users: UsersService)`), static methods, inherited methods and methods of an object literal held in a `const`. A summary is computed only when an argument is request input, or when the function is written inside another function and can read it itself.

   Recursive functions are summarised to a fixed point: a call back into a function still being summarised uses what is known so far, and the group is run again until nothing changes, at most 3 rounds. A summary has its own budget of 100,000 steps (its callees' work not included), calls nest at most 20 deep, and at most 8 parameters of a function are followed. A file that reaches any of these limits, or whose recursion has not settled after 3 rounds, is counted in the module's message; the call that could not be summarised is treated like an unknown function.

## What makes a value safe

| Pattern | Why |
|---|---|
| `query("... $1", [id])`, `?`, `:name`, `` sql`...` ``, `` prisma.$queryRaw`...` `` | The value is bound and never becomes SQL text |
| `if (!ALLOWED.includes(col)) return;`, `Set.has`, `in`, `MAP[key]`, `===` with a constant, `switch` | The text is one of a fixed set, where the check holds |
| `Number(x)`, `parseInt(x)`, `+x`, `typeof x === "number"`, `isNaN(x)` with an early return | The result is a number; only the converted value is safe, not the original text |
| `/^[a-z_]+$/i.test(x)`, `x.replace(/[^a-z0-9_]/gi, "")` | Anchored, and only letters, digits, `_` and `.` |
| `/^[\w .#-]+$/.test(x)` and then `'${x}'` | No quote and no backslash: safe between quotes, still reported outside them |
| `'"' + name.replace(/"/g, '""') + '"'` | The standard way to quote a name; only between the same quotes |
| `assertColumn(col)`, `if (!isColumn(col)) return;` with a function of the same file | The function makes one of the checks above and throws or returns when it fails; the argument must be a variable or a property (`col`, `req.query.sort`), not an expression (`col.trim()`), and the function must not reassign its parameter |

Not accepted: a block list (`if (x.includes(";"))`), a length or truthiness check, a pattern without anchors, doubling `'` by hand (MySQL also reads `\'` as a quote), or `isNaN(parseInt(x))` (`parseInt("1; DROP")` is 1).

A table or column name cannot be a bound parameter, so a values array next to `ORDER BY ${req.query.sort}` does not protect it.

## Examples

Reported:

```js
const sql = `SELECT * FROM users WHERE name = '${req.query.name}'`;
await db.query(sql);
```

Reported, on the line of the SQL call, with the call chain `find()`:

```js
function find(name) {
  return db.query(`SELECT * FROM users WHERE name = '${name}'`);
}
app.get("/users", (req, res) => find(req.query.name));
```

Not reported:

```js
const column = COLUMNS.includes(req.query.sort) ? req.query.sort : "id";
await db.query(`SELECT * FROM users WHERE name = $1 ORDER BY ${column}`, [req.query.name]);
```

```js
function assertColumn(col) {
  if (!COLUMNS.includes(col)) throw new Error("unknown column");
}
app.get("/users", async (req, res) => {
  assertColumn(req.query.sort);
  res.json(await db.query(`SELECT * FROM users ORDER BY ${req.query.sort}`));
});
```

Known false negative: input that is stored in the database by one request and read into a query by another.

## Limits

- **Same file only.** A function imported from another file, or from a package, is not followed: its result counts as request input when an argument is, and the message names it. So a repository in another file that receives request input from a controller is not reported. A plain parameter is never a source.
- **Calls that are not resolved without types.** A function held in a `let` or passed as a callback by name (`list.forEach(addFilter)`), a method of an object whose class is not visible in the file (a parameter, a field assigned in the constructor body), and computed method names are not followed.
- **A request object passed whole** (`helper(req)`) is followed only when the function's parameter name, type or decorator says it is a request; a parameter named otherwise reads nothing from it.
- **One finding per SQL call.** When several callers reach the same SQL call, the first path found is the one the message names.
- **Stored input** (second-order injection) is not followed: rows read from a database are trusted. Telling stored input apart would need to know which tables and columns hold values that came from a request at some earlier time, which source code alone does not say; treating every row as input would report almost every query that uses a column value.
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
- Following functions of the same file (added after this measurement) left the development result unchanged: 95 TP, 0 FP, 4 FN, 99 TN. The held-out cases were not run again; they have still been used once.
- Precision on real projects has not been measured.
