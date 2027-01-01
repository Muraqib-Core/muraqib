---
title: Guards and checks
type: reference
created: 2026-11-04
updated: 2026-12-23
sources:
  - code: src/core/base-guard.ts
  - code: src/core/security-patterns/request-input.ts
  - code: src/core/security-patterns/sql-rule.ts
verified_at: b665e43
---

# Guards and checks

> Part of the [Muraqib documentation](../README.md). The guard table below is generated; see [REFERENCE.md](REFERENCE.md) for the full generated reference.

## 🔎 What it checks

<p align="center">
  <img src="assets/pillars.svg" width="100%" alt="Four pillars: Security, Performance, Architecture and Agent-ready.">
</p>

### 🔐 Security Auditing
- **Injection Prevention**: SQL/XSS detection and prevention
- **Secret Detection**: API keys, passwords, tokens, credentials
- **Auth/Crypto Validation**: Security protocols and cryptographic best practices
- **Security Headers Analysis**: HTTP security header validation

### ⚡ Performance
- **Memory Management**: Heap leak detection and memory profile analysis
- **Bundle Optimization**: Size monitoring and budget enforcement (14 KB default)
- **Network Analysis**: Latency measurement and optimization recommendations
- **Dead Code Detection**: Unreachable code and unused exports
- **Dependency Analysis**: Circular dependencies and duplication detection
- **Async Patterns**: Floating promises and missing await validation
- **Cache Strategy**: Performance optimization and caching recommendations
- **Image Optimization**: Image size analysis and format recommendations
- **Render Blocking**: Render-blocking resource detection
- **HTTP/2 Support**: Protocol and compression optimization

### 🏗️ Architecture Validation
- **Configuration Validation**: Environment variables and config file validation (in nested packages too with `--workspaces`, see [[config-audit]])
- **Docker Best Practices**: Containerization checks and recommendations
- **Compatibility Checking**: Node.js version and peer dependency validation (in nested packages too with `--workspaces`, see [[cli]])
- **AI-Powered Recommendations**: Context-aware issue resolution suggestions

### 🤖 AI Integration
- **AI-Complementary**: Works with AI-generated code to catch issues
- **Secret Detection**: Advanced pattern matching for sensitive data
- **Intelligent Recommendations**: AI-powered fix suggestions

## 🏛️ Architecture Overview
### Core Components

#### BaseGuard (Abstract Base Class)
The foundation for all audit modules. Each guard specializes in one audit category:

```typescript
import { BaseGuard, AuditContext, AuditResult } from '@muraqib/core';

class CustomGuard extends BaseGuard {
  constructor(context?: AuditContext) {
    super('custom-guard', context);
  }

  async execute(): Promise<AuditResult> {
    // Implement audit logic
    const issue = this.createIssue(
      'CUSTOM_001',
      'warning',
      'Issue Title',
      'Issue description',
      { file: 'src/app.ts', line: 42 },
      'How to fix this'
    );
    
    return this.issues([issue], 'Found issues');
  }
}

const guard = new CustomGuard({ projectRoot: process.cwd() });
const result = await guard.run();
```

#### Built-in Guards

Generated from every class that `extends BaseGuard` (the purpose comes from its JSDoc):

<!-- AUTO:guards:start -->
| Guard | Source | Purpose |
|-------|--------|---------|
| `AsyncGuard` | `src/core/async-guard.ts` | Detects floating promises, missing `await`, and callback-hell patterns in `.ts`, `.tsx`, `.mts`, `.cts` and `.jsx` files. |
| `BundleBudgetGuard` | `src/rules/bundle-budget-guard.ts` | Checks source files against the 14 KB first-round-trip budget. Severity levels used: warning. A project with no measurable source files is reported as skipped, never as a pass. |
| `CachePerformanceGuard` | `src/core/performance/cache-performance-guard.ts` | Checks the cache max-age and compression settings read from the environment. Severity levels used: warning. |
| `CompatibilityGuard` | `src/core/compatibility-guard.ts` | Validates dependency compatibility: Node.js engine ranges, end-of-life runtimes and peer dependencies. Severity levels used: error. |
| `ConfigGuard` | `src/core/config-guard.ts` | Validates configuration and environment files: missing or invalid variables and unsafe settings. Severity levels used: critical, error, warning, info (config `low` maps to info). |
| `DeadCodeGuard` | `src/rules/dead-code-guard.ts` | Dead code guard class. Detects empty functions, unreachable branches and unused exports. Severity levels used: warning. |
| `DependencyGuard` | `src/core/dependency-guard.ts` | Analyses dependencies for circular imports, duplicate and outdated packages, and deprecated APIs. Severity levels used: info (duplicate packages), warning. |
| `DockerGuard` | `src/core/docker-guard.ts` | Guard-layer adapter over the scan layer's DockerScanner (Dockerfile, compose, .dockerignore rules). Replaces the earlier naive string-matching implementation. |
| `EnvDocsGuard` | `src/core/env-docs-guard.ts` | Guard that reports environment variables read in source but missing from `.env.example`. |
| `EnvGuard` | `src/core/env-guard.ts` | Validates the process environment (DATABASE_URL, PORT, cache settings and any presets) with the env engine. Severity levels used: error. |
| `HttpOptimizerGuard` | `src/core/performance/http-optimizer-guard.ts` | Probes a live URL for its HTTP protocol and cookie size and weighs them against the project's resource count. Severity levels used: warning (an unreachable URL is reported as an error, never as a pass). |
| `ImageGuard` | `src/core/performance/image-guard.ts` | Audits image assets for oversized files and non-optimal formats. Severity levels used: warning. |
| `MemoryGuard` | `src/core/memory-guard.ts` | Inspects heap, RSS and external memory usage and flags leak risk against configurable thresholds. Severity levels used: warning, critical, error. |
| `NetworkLatencyGuard` | `src/core/performance/network-latency-advisor.ts` | NetworkLatencyGuard - measures real response latency and first-payload size of a URL. |
| `ReactGuard` | `src/core/react-guard.ts` | Guard that reports React mistakes in `.tsx` and `.jsx` files: an `async` callback given to `useEffect`, `useLayoutEffect` or `useInsertionEffect` (code `REACT_ASYNC_EFFECT`). Severity levels used: warning. |
| `RenderBlockingGuard` | `src/core/performance/render-blocking-guard.ts` | Checks the project's root index.html for scripts and stylesheets in `<head>` that block rendering. Severity levels used: error (synchronous script), warning (stylesheet). No index.html means skipped. |
| `SecretGuard` | `src/core/secret-guard.ts` | Detects hardcoded secrets, in the added lines of a change or in a whole project, and reports them as {@link AuditIssue}s (see the file header). |
| `SecurityGuard` | `src/core/security-guard.ts` | Probes a target URL for missing HTTP security headers and common web vulnerabilities. Severity levels used: error, warning, critical. |
| `SecurityPatternsGuard` | `src/core/security-patterns-guard.ts` | Guard that reports insecure code patterns in a project's JavaScript and TypeScript source: disabled TLS verification, weak or default signing secrets, and `eval`, shell commands and SQL built from request input. Severity levels used: error, warning. |
| `SqlInjectionGuard` | `src/core/sql-injection-guard.ts` | Guard that follows request input to SQL text with data-flow analysis inside each function and through calls to functions of the same file (SQL injection, CWE-89). Severity levels used: warning. |
<!-- AUTO:guards:end -->

#### React guard in `muraqib audit`

`react-guard` reads `.tsx` and `.jsx` files only (never `.ts`, tests, fixtures or examples) and reports one rule, always as a `warning`:

| Code | What it reports |
|------|-----------------|
| `REACT_ASYNC_EFFECT` | The callback given to `useEffect`, `useLayoutEffect` or `useInsertionEffect` is `async` (`useEffect(async () => ...)`, `React.useEffect(async function () ...)`). The callback then returns a Promise, so React ignores the cleanup it was meant to return. `useLayoutEffect` and `useInsertionEffect` are included because they have the same cleanup contract. |

Not reported, on purpose: an async IIFE or an inner async function called from a sync effect (`useEffect(() => { void run(); })`), an async function defined elsewhere and passed by name (`useEffect(load, [])`, which needs type information), `useCallback(async ...)` and `useMemo`, a method called `obj.useEffect(`, and a file that declares its own `useEffect`. Text in comments, strings, template literals and JSX text never counts.

Silence a finding with `muraqib-ignore-react` on the call's line or on the line above it, or list the file in `.muraqibignore`. The agent keeps `react-guard` issues as `manual` steps.

**Not detected** (on purpose; they need types or semantics that a lexical check does not have): `dangerouslySetInnerHTML` with a non-literal value, `async` JSX handlers without `try`/`catch`, stale closures and missing hook dependencies (use `react-hooks/exhaustive-deps`), `target="_blank"` without `rel`, and tokens kept in `localStorage`. A trial on 14 public projects showed these either have no findings or mostly false ones.

#### Security patterns guard in `muraqib audit`

`security-patterns-guard` looks for insecure code that AI assistants (and people in a hurry) often write in Node, TypeScript, JavaScript and React projects. It runs by default, reports request input that runs as code or becomes part of a query (`SEC_EVAL_INPUT`, `SEC_EXEC_INPUT`, `SEC_SQL_CONCAT`, `SEC_NOSQL_INJECTION`) as an `error`, which fails the audit, and everything else as a `warning` and never prints a secret value, a query or a command: a finding carries a rule description and a length at most.

| Code | What it reports |
|------|-----------------|
| `SEC_TLS_DISABLED` | TLS certificate verification turned off: `rejectUnauthorized: false`, or `process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"` (also `'0'`, `0` and the `["..."]` form). |
| `SEC_WEAK_SECRET` | A weak or default signing secret written in the code: `jwt.sign(x, "secret")`, `session({ secret: "keyboard cat" })`, `JwtModule.register({ secret: "secretKey" })`, `process.env.JWT_SECRET \|\| "supersecret"`. A literal is weak when it is shorter than 32 characters or a known default or placeholder; the message gives its length only. |
| `SEC_EVAL_INPUT` | `eval(...)`, `new Function(...)` or Node's `vm` (`vm.runInNewContext`, `new vm.Script`) of request input (`req.body`, `req.query`, `request.nextUrl`, `ctx.query`, `c.req`, a bare `body` / `query` / `params` / `formData`, or a variable assigned from them in the same file). For `Function` and `vm` a bare `body` / `query` / `params` counts only when a property of it is read (`body.code`), because code generators use those names for their own source. |
| `SEC_EXEC_INPUT` | `exec`, `execSync` (also `child_process.exec` and a `promisify(exec)` name) or `spawn` / `spawnSync` / `execFile` with `shell: true` or a shell given a command (`spawn("sh", ["-c", ...])`), also under a renamed import, whose command is built from request input. |
| `SEC_SQL_CONCAT` | SQL built from request input by concatenation or interpolation and passed to `.query`, `.execute`, `.raw`, `.$queryRawUnsafe` or `.$executeRawUnsafe` (pg, mysql2, sequelize, knex, TypeORM, Prisma). A values array next to an interpolated `ORDER BY ${req.query.sort}` is still reported. |
| `SEC_NOSQL_INJECTION` | Request input or a function parameter inside a MongoDB `$where` string, which the database runs as JavaScript. |
| `SEC_NOSQL_OPERATOR` | A `req.body.x` value, or a whole `req.body` / `req.query`, used as is in a MongoDB filter (in a file that imports a Mongo library), so `{"$ne": null}` matches every record. |
| `SEC_SSRF` | `fetch`, `axios`, `got`, `http.get` ... of a URL (also `axios({ url })`) whose host comes straight from the request, also when more text is appended to it (server files only). |
| `SEC_OPEN_REDIRECT` | `redirect(...)` to a target that comes straight from the request. |
| `SEC_XSS` | Request input written into an HTML `res.send`, Angular's `bypassSecurityTrust*` on a value that is not a constant, or template escaping turned off (`autoescape: false`, `noEscape: true`). |
| `SEC_WEAK_HASH` | A password-named value hashed with `createHash("md5" \| "sha1")`, `md5()` or `sha1()`. |
| `SEC_PLAINTEXT_PASSWORD` | A stored password compared as text, or a password inserted (`insert` / `insertOne`) in a file that never calls a password hash. |
| `SEC_SESSION_COOKIE` | An `express-session` cookie with `httpOnly: false`, without `secure`, or without `maxAge` / `expires`. |

Not reported, on purpose: a setting behind an explicit opt-in or development-only condition (`allowInsecureSsl ? { rejectUnauthorized: false } : ...`, `if (process.env.NODE_ENV !== "production")`, `case "no-verify":`); a secret read from the environment with no fallback, an empty literal, a computed secret and a long random-looking literal (that is `secret-guard`'s hardcoded-secret finding); a static command, a constant interpolation, a number made with `Number(...)`, `execFile` and `spawn` without a shell, `regex.exec(...)` and `.eval(...)` method calls, a file that never imports `child_process`; a parameterized query (`$1`, `?`) with no interpolation, a tagged template (`sql\`...\``, `prisma.$queryRaw\`...\``), constants, arithmetic, placeholder lists (`ids.map(() => "?").join(",")`), `escape(...)` and digest calls, and an interpolated value that is only a parameter of the enclosing function.

It reads `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.mts` and `.cts` files and no other guard's extension list changes. It skips everything `isNonProductionPath` skips (tests, mocks, fixtures, benchmarks, examples, docs), plus `integration/` and `scripts/` folders and `test-environment*` files; build output, minified and generated files; files over 200,000 characters; and a `.js`, `.jsx`, `.mjs` or `.cjs` file that has a TypeScript source of the same name next to it. Silence a finding with `muraqib-ignore-security` on its line or on the line above it, or list the file in `.muraqibignore`. Leave the guard out with `--skip-modules security-patterns-guard`; `--skip-security` only turns off the HTTP headers check. The agent keeps every `SEC_*` issue as a `manual` step.

> ⚠️ The new request rules are lexical. A target checked against an allow-list is still reported, and a value passed through a helper is not followed: `security.hash(password)` calling MD5 in another function or file is not seen (`src/core/security-patterns/web-rules.ts`).

> ⚠️ When widening a rule in `src/core/security-patterns/`: a `const` declared with a literal stays constant even if another variable of the same name holds request input (`request-input.ts` taints names for the whole file), and a placeholder list built from `req.body.ids` is safe although its name is tainted (`sql-rule.ts`). The fixtures in `tests/fixtures/security-patterns/` catch both.

**Not detected** (a lexical check has no data flow or types): a value that reaches the call through a function parameter, another function or another file; SQL built into a variable and passed later (`const q = ...; db.query(q)`); `eval`-like APIs other than `eval` (`new Function`, `vm`); `execa`, `shelljs` and other shell wrappers; a fast or unsalted hash other than MD5 / SHA-1, `Math.random()` for tokens, `createCipher`; CORS settings, CSRF, helmet, `cookie-session` and `res.cookie` flags, path traversal; unescaped output written in a template file, `marked` settings; a password handed to a data-access function of another file and compared by the database there; TLS settings in `.env`, Docker or CI files.

#### SQL injection guard (opt-in)

`sql-injection-guard` follows request input through variables, branches, loops and calls to functions of the same file until it reaches SQL text (`SEC_SQL_INJECTION`, an `error`). It is not part of a default audit; run it with `--modules sql-injection-guard`. Sources, sinks, accepted checks, limits and benchmark results: [[sql-injection]].

#### Secret and env guards in `muraqib audit`

`secret-guard` and `env-docs-guard` run by default and share one rule for **non-production paths**: `*.test.*`, `*.spec.*`, `*.e2e-spec.*`, seed scripts (`seed.ts`, `db.seed.ts`), and anything under `test/`, `tests/`, `__tests__/`, `__mocks__/`, `e2e/`, `seed/`, `seeds/`, `seeders/`, `bench/`, `benchmark(s)/`, `fixture(s)/`, `example(s)/` or `doc(s)/` (`isNonProductionPath` in `src/utils/non-production-path.ts`, the same check the agent planner uses to rank code last).

`secret-guard` does not use the source-file selection of the other rules (`src/utils/secret-files.ts`). It searches every text file: source, JSON, YAML, TOML, HTML, CSS, `public/`, generated and minified files and lines of any length. In a git repository that means tracked files plus untracked files git does not ignore; elsewhere every file. Left out: `node_modules`, build output (`dist/`, `build/`, `out/`, `coverage/`, `.next/`, `.nuxt/`, `storybook-static/`), lockfiles, source maps, binary formats and real `.env` files (those belong to `config-guard`; `.env.example`-style templates are searched). A file over 5 MB or one that cannot be read is named in a `SECRET_SCAN_INCOMPLETE` warning. Documentation (`*.md`, `*.txt`, ...) and env templates follow the non-production rules. In files that are not JavaScript or TypeScript, and for any quoted key (`"password": "..."`), a password value made only of letters and separators (a translation, `"string"`, a message key) is not reported. Unquoted values (`password: abc` in YAML) are matched only when they have a known token format.

The other source rules scan `.ts` (`DEPRECATED_API`), `.ts`/`.js` (env docs, dependencies) or the per-rule list in the table below (async, dead code). They skip `build/`, `out/`, `.next/`, `public/`, minified and generated files and files over 1 MB.

##### Suppressing a secret finding

`muraqib-ignore-secret` on the line and `.muraqibignore` are both part of the change under review, so for secrets they never remove a finding:

- Each suppressed finding is listed by location, without the value, as `SECRET_SUPPRESSED` (`info`). The text report always lists all of them.
- In CI (the `CI` variable is set and is not empty, `0` or `false`) a suppressed **critical** secret stays critical and fails the run. Remove it, or use a documented example value or a placeholder. A project that has to accept one can record it in a [[cli]] baseline (`--baseline`).
- `muraqib audit --no-ignore` disregards both mechanisms (and `.muraqibignore` for every guard).

The pre-commit hook still skips marked lines.

A `critical` secret that is a false positive, step by step:

1. Use a placeholder, a documented example value or an environment variable in the code, if you can.
2. Otherwise remove a `muraqib-ignore-secret` marker from the line. A baseline recorded while the marker is there holds the suppressed entry, and does not accept the finding in CI.
3. Run `muraqib audit --update-baseline` and commit `.muraqib-baseline.json`.
4. Run CI with `muraqib audit --baseline .muraqib-baseline.json`. Changing the line makes the finding new again.


#### Which file types each rule reads

Each async and dead-code rule has its own extension list (`src/utils/rule-extensions.ts`); a rule not listed is `.ts` only. A rule is enabled on a new extension only after a trial showed at most 10% false positives for it there. Outside `.ts`, findings that are an error on `.ts` are reported as `warning`. `.js`, `.mjs` and `.cjs` are not scanned by these rules. `security-patterns-guard` has its own list and reads all eight JavaScript and TypeScript extensions.

| Rule | `.ts` | `.tsx` | `.mts` / `.cts` | `.jsx` |
|---|---|---|---|---|
| `ASYNC_THEN_WITHOUT_CATCH`, `ASYNC_MISSING_AWAIT`, `ASYNC_FLOATING_PROMISE`, `ASYNC_UNHANDLED_PROMISE`, `ASYNC_CALLBACK_HELL` | yes | yes | yes | yes |
| `EMPTY_FUNCTION`, `UNREACHABLE_CODE`, `UNUSED_EXPORT` | yes | yes | yes | yes |
| `DEPRECATED_API` | yes | no | no | no |

`ASYNC_FLOATING_PROMISE` reports a bare `fetch` or `axios` call by name. A bare `request` or `query` is reported only when the code shows that it returns a promise (see [[limitations]]). A dropped call is found also when it shares its line with other code (`function f(): void { save(); }`). The arguments may span any number of lines: the chain is read from the closing parenthesis of the call, and it is handled when it goes on into `.catch()` or a `.then(ok, fail)`. A `.catch()` inside the arguments or in another statement does not count.

A dropped chain such as `fetch(url).then(use);` is one problem and is reported once, as `ASYNC_THEN_WITHOUT_CATCH`, with the severity `ASYNC_FLOATING_PROMISE` would have had (`error` in `.ts`); another dropped call on the same line is still reported. A baseline written before this has an `ASYNC_FLOATING_PROMISE` entry for such a chain: nothing new is reported, the entry just counts as resolved and `--prune` removes it (see [[cli]]).

Inside a function or callback that is not `async` (a `useEffect` body, an event handler), no async rule advises `async`/`await`: the recommendation says to use `.catch()`, `void` or a named `async` function, and not to make the callback `async`.

Known limits: a name that appears only in JSX text still counts as a consumer of an export; framework entry files (Next `app/`, `pages/`, middleware, `*.stories.*`) are skipped for `UNUSED_EXPORT`.

- `secret-guard`: in a non-production path a weak match is skipped and a strong (known-format) match is reported as `warning` instead of `critical`, so test data cannot fail an audit. In any path, a weak `password = "..."` whose quoted value contains whitespace (a message or sentence) and a weak `Bearer` followed by more words (a title) are skipped. Production code keeps its severities. In a test or fixture file only (`tests/`, `__tests__/`, `e2e/`, `*.test.*`, `*.spec.*`, `fixture(s)/`, `__fixtures__/`, `__mocks__/`; not examples, seeds or docs), a self-declared dummy is not reported at all: an optional `sk-`, `sk-proj-` or `sk-ant-` prefix, then `test`, `fake`, `dummy` or `mock` as a separate `-` / `_` word, then one pattern of at most 16 characters repeated (16 characters or more, two copies or more), as in `sk-test-1234567890abcdef1234567890abcdef`. Both are required: a random body, a cycled body without the word, a single non-repeated run, and Stripe's `sk_test_` / `sk_live_` keys are still reported. A committed `.env` file in a fixtures folder keeps its own checks. A PEM private-key header counts only when a base64 run of at least 40 characters follows it, in any path: a header alone, in a comment, or followed by `${key}` is not a secret.
- `secret-guard` also reports (as a non-blocking `warning`, code `SECRET_API_KEY`) a secret-named key assigned a random-looking string: `apiKey: "..."`, `const secret = "..."`, `"client_secret": "..."`, `accessToken = '...'` (key words as in `isSensitiveKey`: `secret`, `token`, `auth`, `jwt`, `api key`, `private key`, ...; a key ending in `url`, `name`, `file`, `header`, ... is not a secret). The value must have at least 32 characters, no whitespace, a digit, at least two character classes and entropy of 3.5 bits per character or more. Placeholders (`your-api-key-here`, `changeme`, `<...>`, `xxx`), values containing `example`, `dummy`, `test`, `fake`, `mock` or `sample`, URLs, paths, interpolations (`${...}`), empty strings and `process.env` / `import.meta.env` reads are not reported. A value already reported by another rule (a known token format, a password, a database or webhook credential) is reported once. In a test path this advisory match is skipped like any weak match.
- `secret-guard` finds `Authorization: "Bearer <token>"` when the token is closed by a quote, a backtick, `)`, `,` or `;`, as well as by a space or the end of the line. A token needs at least 20 characters, so `"Missing Bearer token"` is prose, not a secret.
- `secret-guard` also reports, as a non-blocking `warning`, three more ways to hardcode a credential for HTTP Basic authentication or a URL: `Authorization: "Basic <base64>"` (code `SECRET_BASIC_AUTH`; the base64 is decoded and must be exactly `user:password` with a printable text, a non-empty user and a real password, so `Basic Authentication`, `Basic InvalidBase64` and `Basic ${token}` are never reported), `Buffer.from("user:password").toString("base64")` or `btoa("user:password")` with plain quoted text (also `SECRET_BASIC_AUTH`; the password needs 6 characters at least, `${...}` text is skipped), and `scheme://user:password@host` (code `SECRET_URL_CREDENTIAL`; the user may be empty, as in `redis://:password@host`). A sample or placeholder password (`password`, `admin`, `changeme`, the user name repeated, `xxxx`, `<password>`, `*****`) is not a credential. A `DATABASE_URL` that already carries a real password stays one issue (`SECRET_DB_CREDENTIAL`). A URL on a loopback host (`localhost`, `127.x`, `::1`) whose password is missing, a placeholder, a default (`password`, `postgres`, `root`, ...) or the user name is a local development setup and is not reported, also when the database name, port or password is a `${...}` interpolation in a template literal; a real-looking password on `localhost`, or a default password on another host, is still reported. `config-guard` does not count such a URL as a secret in an env file or `package.json` either. In a tracked `.env` of an examples, fixtures, tests or docs folder, a sample word (`supersecret`, `mysecret`, `password`, ...) is not an exposed secret: the file is reported as tracked only (`CONFIG_TRACKED_ENV_FILE`); the same word in the project's own `.env` is still `CONFIG_EXPOSED_SECRET`. The agent keeps all three as `manual` steps, and the explainer and the AI request builder redact them.
- **The password of a remote database is `critical`** (`SECRET_URL_CREDENTIAL`, `SECRET_PASSWORD`; `src/core/remote-database.ts`), when all of this is written out in production code; if one part is uncertain the finding stays a `warning`:
  - a PostgreSQL, MySQL, MariaDB, MongoDB, Redis, SQL Server or CockroachDB URL, or an object with `host` and `password` that is passed to a database client (`createPool`, `createConnection`, `new Pool`, `new DataSource`, `new Sequelize`) or has a `database`, `dbName` or `dialect` key or a database `type`;
  - a public host: a full domain name or a public IP address. `localhost`, private networks, Docker service names (`db`), names such as `db.internal` and documentation hosts (`example.com`) are not;
  - a password of 8 or more characters that mixes letters with digits or symbols, and is not a default (`password123`) or a stand-in (`test-...`, `example`).
- `secret-guard` also reports `REACT_PUBLIC_ENV_SECRET` (`warning`): a variable with a browser-exposed prefix (`NEXT_PUBLIC_`, `VITE_`, `REACT_APP_`, `EXPO_PUBLIC_`, `GATSBY_`, `PUBLIC_`) whose **name** says secret (a word `SECRET`, `PRIVATE`, `PASSWORD`, `TOKEN` or `CREDENTIAL`, or a name ending in `KEY`: `NEXT_PUBLIC_API_SECRET`, `VITE_ADMIN_PASSWORD`, `PUBLIC_GITHUB_TOKEN`). A bundler copies such a variable into the client code whatever git says, so it is reported for the `.env*` files of the **project root** (read from disk: a folder without git and a gitignored `.env.local` count; `.env.test` and nested folders do not) when the value is set and is not a placeholder, a reference (`${OTHER}`), a flag, a number or a public token format (`pk_`, `pk.`, `AIza`), and for the first read of such a name in source (`process.env.X`, `import.meta.env.X`, outside tests). Names that are public by design are never reported: `ANON`, `PUBLISHABLE`, `PUBLIC_KEY`, `SITE_KEY`, `SEARCH_KEY`, `DSN`, `FIREBASE`, `MEASUREMENT`, `ANALYTICS`, `GTM`, and names ending in `URL`, `ID`, `NAME`, `PATH`, `ENABLED`. The issue names the variable and the file and line; **the value is never part of it**. Suppress it with `muraqib-ignore-secret` on the line or `.muraqibignore` (it stays listed, see above). The agent keeps it as a `manual` step: it never rewrites an env file. Destructuring (`const { NEXT_PUBLIC_X } = process.env`) is not followed.
- `secret-guard` scans test files (`tests/` and `e2e/` at any depth, `*.test.*`, `*.spec.*`) by default, under the non-production rules above. `includeTests: false` in `ProjectSecretScope` leaves them out. The agent keeps these findings and every Bearer finding as `manual` steps: `muraqib-agent fix` does not rewrite a fixture or a header.
- `env-docs-guard`: reads in non-production paths do not count, and variables the platform provides are never reported: `NODE_ENV`, `CI`, CI detection variables (`GITHUB_ACTIONS`, `CIRCLECI`, `GITLAB_CI`, `TRAVIS`, `BUILDKITE`, `JENKINS_URL`, `TF_BUILD`, ...), `TERM`, `NO_COLOR`, `FORCE_COLOR`, `COLORTERM`, `HOME`, `USER`, `SHELL`, `TMPDIR`, `PATH`, the variables GitHub Actions sets for every job (`GITHUB_OUTPUT`, `GITHUB_SHA`, ...), and the prefixes `XDG_`, `npm_config_`, `npm_package_`, `npm_lifecycle_`. `PORT`, `HOST` and credentials (`GITHUB_TOKEN`, `*_KEY`, ...) are still reported. The list is `PLATFORM_VARIABLES` in `src/core/env-docs-guard.ts`.

#### Guard Results

Each guard returns a structured `AuditResult`:

```typescript
interface AuditResult {
  status: 'ok' | 'warning' | 'issues' | 'error';
  module: string;              // Guard name
  issues: AuditIssue[];        // Detected issues
  message: string;             // Human-readable summary
  timestamp: number;           // When audit ran
  duration: number;            // Execution time (ms)
}

interface AuditIssue {
  code: string;                // Issue identifier
  severity: 'critical' | 'error' | 'warning' | 'info';
  title: string;               // Short title
  message: string;             // Detailed description
  location?: {                 // Source location
    file: string;
    line?: number;
  };
  recommendation?: string;     // How to fix
  tags?: string[];             // Categorization
}
```

## 📚 API Reference

### BaseGuard Methods

```typescript
// Core execution
async run(): Promise<AuditResult>
abstract execute(): Promise<AuditResult>

// Result creation
protected ok(message: string): AuditResult
protected issues(issues: AuditIssue[], message?: string): AuditResult
protected createResult(status, issues, message): AuditResult
protected issuesFromFindings(findings: readonly GuardFinding[], title: string, recommendation: string): AuditIssue[]  // a finding's own `recommendation` wins over the shared one

// Issue creation
protected createIssue(
  code: string,
  severity: 'critical' | 'error' | 'warning' | 'info',
  title: string,
  message: string,
  location?: { file: string; line?: number },
  recommendation?: string,
  tags?: string[]
): AuditIssue

// Utility methods
protected log(message: string): void
protected warn(message: string): void
protected error(message: string): void
protected parseJSON<T>(json: string, fallback: T): T
protected formatDuration(ms: number): string
protected formatBytes(bytes: number): string
```

The status that a list of issues implies (the most severe issue wins; `info` alone stays `ok`) is also exported as `statusForIssues(issues)` from `src/core/base-guard.ts:49`, so code outside a guard can compute it the same way.

### AuditContext

```typescript
interface AuditContext {
  projectRoot: string;     // Project root directory
  timestamp: number;       // Audit timestamp
  environment: string;     // 'development' | 'production' | etc
  nodeVersion: string;     // process.version
  npmVersion: string;      // npm version
  gitBranch?: string;      // Current git branch
  gitCommit?: string;      // Current git commit hash
}
```

## Running your own guard

You do not need to change this package to add a guard. Pass it to the orchestrator; it runs after the built-in guards, is timed and error-contained like them, and is filtered by `moduleFilter` / `skipModules` on its module name.

```typescript
import { AuditOrchestrator, BaseGuard, type AuditContext, type AuditResult } from '@muraqib/core';

class LicenseGuard extends BaseGuard {
  constructor(context?: AuditContext) {
    super('license-guard', context);
  }
  async execute(): Promise<AuditResult> {
    return this.ok('licenses checked');
  }
}

const result = await AuditOrchestrator.create(context, {
  customGuards: [(ctx) => new LicenseGuard(ctx)], // or a ready instance
}).execute();
```

`GuardFactory.registerGuard(...)` does the same on a factory you hold. Registrations belong to that one instance; there is no global registry. Why it is built this way: [[guards-extend-baseguard]].

## Adding a New Guard

1. Create a new file under `src/core/` extending `BaseGuard`
2. Implement `async execute(): Promise<AuditResult>`
3. Export from `src/index.ts`
4. Add tests under `tests/unit/core/`
5. Update the guard documentation (this file) with guard details
