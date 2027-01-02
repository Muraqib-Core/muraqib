# Muraqib agent v2

`muraqib-agent` turns the Muraqib audit into an ordered plan and, for a short list of problems, into verified fixes. It is a separate command and **detects nothing itself**: every issue comes from the v1 audit (`muraqib`, read through `src/agent`), and agent-v2 only plans, fixes with verification, explains and writes the PR text.

## What it does

| Command | What you get |
|---|---|
| `muraqib-agent run` | The whole loop in one command: plan, verified fixes, one question, apply on a new branch, re-audit the real project, Markdown report. `--dry-run` writes nothing, `--yes` skips the question (CI), `--report <file>`, `--pr-description`. Exit codes: 0 completed, 1 error or a new issue appeared, 2 usage error. See `muraqib-agent run --help` and docs/agent-v2.md. |
| `muraqib-agent ask "<request>"` | A model (Gemini, on your own key) picks the tools and you approve each change. The result table comes from the checks. See `ask/README.md`. Not yet run against the real service. |
| `muraqib-agent plan` | A ranked list of what to fix first. Works offline, no LLM. `--json` for machines. |
| `muraqib-agent plan --osv --docker` | Also lists dependency advisories (OSV) and Docker findings from the v1 scan layer. Network, off by default; the same two flags work on `fix` and `pr-description`. Their steps are always `manual` and show the scan layer's advice. A fix's verification audit never uses them, so it stays offline. |
| `muraqib-agent plan --explain [--lang ar\|en]` | The same plan plus a short explanation per step. Gemini if a key is set, built-in text otherwise. |
| `muraqib-agent fix` (same as `--dry-run`) | A patch file with fixes that were verified by re-running the audit. The project is not touched. |
| `muraqib-agent fix --apply` | Applies fixes on a new branch `agent/fix-<time>`, asking before each one. Nothing is committed. |
| `muraqib-agent pr-description` | A PR description (problem, solution, testing) written from the real verification result. |
| `muraqib-agent eval` | Runs the fixers on nine built-in projects with known problems and prints how many fixes were correct. |

## The fixes

1. **Floating promise** (missing `await`): adds `await` inside an `async` function. Outside one it does not guess; it asks you to choose `--choose <issueId>=async` (make the function async), `=catch` (append `.catch(...)`) or `=void` (write `void call()`: fire and forget, the rejection stays unhandled).
   **Unhandled `.then()` chain** (`ASYNC_THEN_WITHOUT_CATCH`, also a floating `fetch(...).then(...)`): when the chain is a statement of its own, such as `fetch(url).then((r) => r.json()).then(setData);`, it appends `.catch((error: unknown) => { console.error(error); })` after the last call (without the type annotation in a `.jsx` file). The error is logged, never swallowed; replace the handler if a failure needs more than a log line. A chain written one call per line gets the handler on its own line, indented like the call before it; the `;`, comments and the file's line endings (CRLF) stay as they were. A chain that ends in `.finally()` gets the handler after it. These shapes are **not** touched, and `plan` shows the reason on the step: a chain that is returned, awaited, assigned, passed as an argument, inside a ternary or a logical expression (`a && load().then(x)`), the body of an arrow function (`onClick={() => save().then(x)}`), already handled in part (a `.catch()` in the middle, `.then(ok, fail)`), a chain whose callback calls `done`, `cb`, `callback`, `next`, `resolve` or `reject` (a log-only handler would leave that caller waiting forever), or started with `cy.` (Cypress commands have no `.catch()`). In a script or CLI the logged error no longer ends the program with an error code, so check that a log line is what you want.
2. **Hardcoded secret**: replaces the literal with `process.env.NAME`, adds an empty `NAME=` to `.env.example`, and warns that the secret must be rotated (and whether it is in git history). **A seed or reset script that loads no `.env` file is left manual**, because nothing would set the variable when it runs. **Client-side code is left manual:** a secret in a file that ships to a browser or an app (a `.tsx`, `.jsx`, `.vue` or `.svelte` file; a `frontend`, `client`, `web`, `public`, `www`, `mobile`, `ios` or `android` folder; an import of React, React Native, Expo, Vue, Svelte, Solid, Preact or Angular; a `"use client"` directive; `window`, `document`, `localStorage` or `import.meta.env`) cannot be protected by an environment variable, because `process.env` is not defined in a browser and a key in a bundle can be read by anyone. `plan` says why on the `why:` line: move the call behind a server or API route that holds the key, and rotate it. When unsure, the file counts as client-side. Server code (Express or Nest handlers, scripts, config, plain backend `.ts`/`.js`) is still fixed.
3. **`.env.example`**: creates or completes it from the variables the code actually reads, with no values. An existing file is preserved.
4. **Unignored `.env`** (`CONFIG_EXPOSED_SECRET` when the file is not git-ignored): adds the file name (`.env`, `.env.local`, ... only the exposed ones, never `.env.example`, `.env.sample` or `.env.template`) to `.gitignore`, creating it when missing. It keeps the existing content, the line endings (CRLF or LF) and the final newline, never duplicates an entry, and a second run changes nothing. It is applied **only when git does not track the file**, and that is asked of your real project (`git ls-files`), never of the temporary verification copy, which has no `.git` and would make every file look untracked. Left manual, with the reason on the `why:` line of `plan` and in the `fix` report: a file git **tracks** (adding it to `.gitignore` does not untrack it: run `git rm --cached <file>` yourself, the agent never does, and treat the values as leaked, rotate them, they stay in history), a `.gitignore` with a negation (`!.env`) that matches it, and a folder that is not a git repository or where `git` is not available (the agent cannot tell whether the file is committed).
5. **Missing `engines.node`** (`CONFIG_MISSING_CONFIG`, title `package.json › engines.node`): appends `"engines": { "node": "<range>" }` as the last key of `package.json` by a text edit, so the indentation (spaces or tabs), CRLF or LF line endings, the final newline and the order of every other key stay as they are. The range is derived, never guessed: from `.nvmrc`, `.node-version`, `.tool-versions`, `volta`, Dockerfiles, compose files, CI configuration (GitHub, Travis, GitLab, CircleCI) and the minimum Vite or Next.js need. It is `>=` the lowest declared version, or the dependency's own range when every declared version satisfies it. With no source, an unreadable one, or sources that disagree, the item stays manual with the reason. An `engines` object that already exists without `node`, a package.json that is not valid JSON and one that sits on a single line stay manual too. Check that your code runs on the range.
6. **tsconfig flag `noImplicitAny`** (`CONFIG_UNSAFE_SETTING`, title `tsconfig.json › noImplicitAny`; the audit reports it only when the file says `"noImplicitAny": false`): flips that one word to `true` in place (comments and line endings kept), **on a temporary copy first**. The fix is kept only if the audit stays clean and the project's own `tsc --noEmit` (run as `node node_modules/typescript/bin/tsc`, so no `npx` or `.cmd` shim is involved) prints **no more errors than before the flip**. A project that already has errors is judged by the difference. When `tsc` stops before it checks types (a syntax error, or a tsconfig option your TypeScript has removed or deprecated, such as `baseUrl` on TypeScript 7), the counts say nothing: the flip stays manual with that reason, and other fixes report the `tsc` layer as not checked. If the flip would add errors the step stays manual and says `left manual: enabling noImplicitAny adds N errors (tsc: A errors before, B errors after)`, followed by the new errors only. Without a `typescript` in the project's `node_modules`, or when the flag is set in an `extends` base, it stays manual with that reason. **`"strict"` is never touched**: the plan marks it manual and says to enable the flags one at a time. The one exception: when the `strict` finding is there and `noImplicitAny` is not written in the file, the agent adds `"noImplicitAny": true` as the first member of a multi-line `compilerOptions` under the same compiler check. That fix resolves nothing (the `strict` finding stays, the issue count does not drop) and its warning says so.

7. **Deprecated `Buffer` constructor** (`DEPENDENCY_DEPRECATED_API` for `new Buffer()` or `Buffer()`): a string literal becomes `Buffer.from(...)`, a whole-number literal `Buffer.alloc(...)`. The audit reports it once per file, so the file is fixed whole or not at all: with any other argument, or a `Buffer` of the file's own, it stays manual.
8. **`async` React effect** (`REACT_ASYNC_EFFECT`): the callback becomes synchronous, its body moves into `const runEffect = async () => {...}` and `runEffect()` gets a `.catch()` that logs. An error that used to be an unhandled rejection is now a console line. Left manual: an effect that returns a value or a cleanup, has parameters or an expression body, carries an ESLint comment, calls a hook imported from somewhere other than React, or when lint forbids `console`.

## How a fix is accepted

Each fix is applied to a temporary copy of the project and the audit is run again. It is kept only if the issue it targets disappears **and** no new issue appears. A fix that fails this is reported as rejected and never applied. Two things are deliberately not compared, because they are not about the code: the folder the audit ran in (a guard that writes a path relative to the working directory, such as `image-guard`, reads differently in the project and in each temp copy, so the folder is removed from every path before two issues are compared; `/` and `\` count as the same), and the findings of `memory-guard` and `network-latency-guard`, which measure the running process or a server and can differ between two audits of the same tree. Every other guard, and the issue the fix targets, stay strict.

## Modes and safety

- `plan`: read-only.
- `fix` / `--dry-run` (default): works on a temp copy and writes the patch to the OS temp directory (the path is printed), so your project stays clean. `--out <file>` writes it where you choose. Check it with `git apply --check`, apply it with `git apply`. A patch never contains a secret value: a file whose diff would show one is left out of the patch (the report names it and points to `--apply`).
- Every `fix` ends with a Summary: issues before -> after, fixes kept, fixes rejected (with the reason) and manual items left. The dry-run number counts secret fixes the same way `--apply` does.
- `plan` shows `what:` and `advice:` for manual steps, hides info-severity and `UNUSED_EXPORT` steps ("N info item(s) hidden (use --all)"; `--all` shows them), and prints a one-line verdict: fail means at least one critical/error issue; warnings never fail it. An unknown `--module` exits 2 and lists the valid modules. `--help` works for every command, and `pr-description` also accepts `--verify-cmd`.
- `fix --apply`: needs a git repository, a clean working tree and an interactive terminal. It creates a new branch and asks `[y/N]` for every fix. Before each question it prints a diff preview of the change on stderr (one line of context, at most 40 lines per file, new files marked). The preview never shows a secret: for fixes that remove one the removed lines are hidden, and any other line that looks like a secret is redacted or hidden.
- **Secrets are never written anywhere.** Fixes that remove a secret are verified but left out of the patch file, because a diff would contain the removed value; they are applied only with `--apply`. Reports, warnings and descriptions mention the location and type only.
- The `process.env.NAME` replacement is typed `string | undefined`; adjust types if your code expects `string`.

## Hiding a likely false positive: `--offer-ignore-secret`

Off unless you pass it, on `fix` and `run`. A secret finding that the plan already calls a likely false positive (an ordinary word such as `reset-password` assigned to a password-like key) is **never** hidden on its own. With the flag, the agent offers to append a trailing `// muraqib-ignore-secret` comment to that one line, and only that case: a real secret, client-side code, a Bearer header or `SEC_WEAK_SECRET` (a different guard, with its own `muraqib-ignore-security` marker) are never offered.

- `fix` lists what could be hidden and writes nothing, not even to the patch file. `fix --apply` and `run` ask `[y/N]` for **each** one. `run --yes` does not answer that question: with `--yes` or without a terminal nothing is hidden and the output says so.
- Hiding is **not fixing**, so it is reported apart: `N findings suppressed with muraqib-ignore-secret (not fixed)` is a line of its own next to the fixes, in the terminal and in the report, and when the issue count drops the before/after line says how much of the drop came from suppressions (`5 fewer: 3 from fixes, 2 hidden by suppression, not fixed`).
- The suppression goes through the same gate as a fix (audit on a temporary copy, then your `--verify-cmd` commands). Skipped lines: not a JavaScript or TypeScript file, an open template literal, a block comment or a backslash continuation.

## Stronger check: `--verify-cmd`

The audit alone does not prove the project still builds or that its tests pass (for example `process.env.NAME` is `string | undefined`). Optionally add your own commands:

```
muraqib-agent fix --verify-cmd "npm run type-check" --verify-cmd "npm test" --verify-timeout 300
```

- Commands run in order, in a temp copy of the project with the fix applied, never in the real project. The copy has no `node_modules`, so the real project's `node_modules` is linked into it (a junction on Windows); if linking fails the outcome says so.
- Each command first runs once on the unmodified copy (cached for the whole session). If it already fails there, the fix outcome shows `verify-cmd baseline already failing - not used` and the command is ignored. If it passes before and fails after the fix, the fix is rejected with `verify command failed: <command> (exit N)` plus the last ~20 lines of output, redacted (a line that still looks like a secret is shown as `(line hidden)`).
- `--verify-timeout <seconds>` (default 120) applies per run; on timeout the whole process tree is killed and the run counts as a failure.
- **Security:** the commands are written by you and run through the platform shell (`shell: true`). `fix` and `run` execute the project's own code (`tsc`, its `lint` and `test` scripts, `--verify-cmd`), also with `--dry-run`: use them only on projects you trust. Variables that look like credentials (token, secret, password, private/API/access key, credential and similar names, or a URL with a password; proxy variables excepted) are removed from the environment of those commands, but the code can still read your files (for example `~/.npmrc` or `~/.aws`). The environment is never logged.
- The report and `pr-description` list the commands that passed. Without `--verify-cmd` nothing changes.

Limits: a command judges the project as a whole, not the single fix; a baseline that already fails cannot be used; every command runs once per proposed fix, so slow commands multiply by the number of fixes. Commands that modify files only change the copy (but writes into the linked `node_modules`, such as caches, reach the real one), and interactive or watch-mode commands never finish and end in the timeout.

## Gemini (optional)

### Setup (step by step)

1. **Get a free key:** open <https://aistudio.google.com/apikey>, sign in with a Google account, choose **Create API key**, copy it.
2. **Install the optional package** where you run Muraqib: `npm i @google/genai`.
3. **Set the key as an environment variable** (never in a file or in the repository):
   - macOS / Linux, current terminal only: `printf "Gemini key: "; read -rs GEMINI_API_KEY; echo; export GEMINI_API_KEY`
   - Windows PowerShell: `$env:GEMINI_API_KEY = "<your key>"`
   - To keep it across sessions, set it in your OS or shell profile. `GOOGLE_API_KEY` also works. `.env` files are not read.
4. **Run:** `muraqib-agent plan --explain --lang ar` (from a clone: `node bin/muraqib-agent.js plan --explain` after `npm run build`).
5. **Check the result:** the last lines should say `Explanations: llm (gemini-flash-lite-latest, 1 request(s), ...)`. Run it again with the same issues and it should say `cached` with 0 requests (covered by tests; not recorded against the real service). `fallback` means the built-in text was used, and the `Note:` line says why (no key, package missing, rate limit, request error, or a possible secret found in the prompt).

On the free tier Google may use submitted content to improve its products (check its current terms). `--explain` sends only redacted issue metadata, never file contents. `fix --ai-fix` is the exception and sends code lines (see "AI-written type annotations" below).

### How it behaves

- Off by default. It runs only with `plan --explain`, and only if `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) is set in the environment. The key is never read from or written to a file.
- Needs the optional package `@google/genai`. Without it, or without a key, `--explain` falls back to built-in explanations and says so.
- Model: the alias `gemini-flash-lite-latest`, set in one place shared with `audit --ai-advisory` (`src/ai/model-config.ts`). Google retires named models, and a retired one answers HTTP 404 even while it is still listed, so the default is an alias. To use another model without editing code, set `MURAQIB_AI_MODEL` (for example `gemini-3.5-flash`; the older name `MURAQIB_AGENT_MODEL` still works).
- What is sent: for the top N steps (default 10, `--explain-top`), the issue code, severity, file, line and a redacted description, in **one** batched request. File contents are never sent by `--explain`. Credentials, `KEY=value` assignments, URL credentials and bearer tokens are replaced with `[REDACTED]`, and if anything that looks like a secret is still in the prompt, nothing is sent.
- Limits: at most 3 requests per run; up to 2 retries after HTTP 429 or 503 (waits 1 s then 2 s); then it falls back to the built-in text. Results are cached on disk in `~/.cache/muraqib-agent` (override with `MURAQIB_AGENT_CACHE_DIR`), keyed by model, language and issue id, so the same issue is not sent twice.
- `--explain` only writes explanations: it never edits code and never decides whether a fix is accepted, so fixes are identical with or without a key. Only `--ai-fix` (below) lets Gemini propose code, and its proposal is accepted or refused by the same verification as any fix.
- Free-tier quotas belong to Google and change; check them in Google AI Studio.
- Status: checked once by hand with a real free key (Windows, `llm` mode, 1 request for 3 steps). Not measured: explanation quality over many issues, and the retry after a 503 against the real service. See `EVALUATION.md`.

### AI-written type annotations (`--ai-fix`)

Off by default, and the only feature that sends code. When `noImplicitAny` was left manual because it adds errors, `fix --ai-fix` / `run --ai-fix` ask Gemini for a type annotation at each place the compiler complains (at most 10), with 3 lines of context, in one request. The content of every string, template, regex, JSX text, long number (6+ characters) and comment is replaced by a token such as `__MQ1__`, also string literal types in the compiler messages; the tokens are swapped back on your machine, and a reply that changes one is discarded. The patch is kept only if the audit stays clean, `tsc` reports no more errors than before and the project's tests pass on a copy (`npm test`, or `--verify-cmd`; none means nothing is sent). Edits that add `any`, `as any`, `@ts-ignore`, `@ts-expect-error` or `eslint-disable`, or change more than the sent line, are refused. `--ai-fix --dry-run` prints the exact request and sends nothing. If the step could not run, the report says `FAILED:` and the exit code is 1. The notice on stderr says what is sent and that on the Gemini free tier Google may use submitted data to improve its products. If the default model answers 404, `gemini-flash-latest` and `gemini-3.5-flash` are tried unless you set `MURAQIB_AI_MODEL` (these fallback names are unverified guesses, not checked against the live service).

### If it says `fallback`

The line starting with `Note:` gives the reason. It never contains your key.

| Note | Meaning | What to do |
|---|---|---|
| `No GEMINI_API_KEY set` | no key in the environment | set it in this terminal (see Setup) |
| `@google/genai is not installed` | optional package missing | `npm i @google/genai` |
| `HTTP 404: model not found or no longer available` | the model was retired (it can still appear in Google's model list) | set `MURAQIB_AI_MODEL` to a model that works for your key |
| `HTTP 400/401/403` | key rejected, restricted, or the API is not enabled for its project | create a new key in Google AI Studio |
| `unavailable (503)` or `rate limit (429) persisted after retries` | Google is busy or the quota is used up | wait and run again |
| `network error ...` | no connection, or a proxy is in the way | check your connection or proxy |
| `A possible secret was found in the prompt` | the safety check blocked the request | nothing was sent; look at the issue text |

To see which models your key can use without printing the key (PowerShell):
`(Invoke-RestMethod -Uri "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100" -Headers @{ "x-goog-api-key" = $env:GEMINI_API_KEY }).models | ForEach-Object { $_.name }`.
A model can be listed and still answer 404, so try one with a tiny request before relying on it.

## Known limits

What the audit sees was measured on small test files (2 November 2026; the secret and environment rows re-checked on 14 December 2026; the secret rows were updated for the stronger secret detection and covered by tests), not guessed. `muraqib-agent` only fixes what the audit reports, so a miss here means no fix is proposed.

| Case | Seen? |
|---|---|
| `fetch("/x");`, `axios.get("/x");` or `request(...)` as a statement in a `.ts` file | yes |
| the same call split over several lines | yes (reported on the first line) |
| a call to an `async` function declared in the same file, with or without arguments (`save();`, `save(1);`, also over several lines), and `this.save(1)` for an `async` method of the same file | yes, as a `warning`; the fixer adds `await` inside an `async` function and asks elsewhere |
| a name that the same file also declares as a synchronous function or method | **no** (ambiguous, left alone) |
| a call to an `async` function imported from another project file with a relative import (`export async function`, an exported `async` arrow const, a default `async function`) | yes, as a `warning` |
| the same function imported from a package, through a barrel re-export (`export { a } from "./b"`) or as `ns.fn()` | **no** |
| `const p = fetch(...)` that is never awaited | **no** |
| `db.query(...);` or any call on an object (`repo.save(x)`, `this.repo.save(x)`) | **no** (the type of the object is unknown; only `this.name()` of the same file is checked) |
| `Promise.all([...]);`, `allSettled`, `race` or `any` as a statement, not awaited, returned, assigned, voided or handled | yes, as a `warning`; the fixer leaves it to you |
| a memory problem (`memory-guard`, heap, RSS) or a slow server (`network-latency-guard`) caused by a fix | **not checked by `fix`**: those findings measure the running process, so verification leaves them out of the "no new issue" comparison |
| a `.then(...)` chain with no `.catch()` | yes, as a `warning`, unless the chain is returned, awaited, assigned or passed as an argument; the fixer appends a logging `.catch()` when the chain is a statement of its own and leaves every other shape to you (see "The three fixes") |
| the same code in a `.js`, `.mjs` or `.cjs` file | **no** (v1 scans `.ts` files only) |
| `process.env.NAME`, `process.env["NAME"]`, `import.meta.env.NAME` missing from `.env.example` (not when written inside a comment or a string literal) | yes |
| `const { NAME } = process.env` on one line (renames and defaults included) | yes |
| the same destructuring split over several lines | **no** |
| `process.env[someVariable]` | **no** |
| a secret in a known format (Stripe, GitHub, AWS, Slack, `sk-`, JWT, PEM) or `password = "..."` | yes |
| a secret-named key (`apiKey`, `secret`, `clientSecret`, `accessToken`, quoted or not) assigned a random-looking value of at least 32 characters (`apiKey: "<random>"`) | yes, as a `warning`; the fixer moves it to `process.env.NAME` |
| a plain word assigned to a password-like key (`RESET_PASSWORD: 'reset-password'`, `password: 'String'`, `password: 'password'`) | the audit can report it (a known false positive of the secret rules); the agent does **not** auto-fix it: `plan` marks it manual and says why. Only letters and `-`, `_`, `.` or space with no digit and no inner capital, a type name, or a value equal to or containing its key name are screened; known token formats and strong passwords are not |
| a long random token with no known prefix that is not assigned to a secret-named key, or a value shorter than 32 characters, or without a digit | **no** |
| `Authorization: "Bearer <token>"` (the token may be followed by a space, a quote, a backtick, `)`, `,` or `;`) | yes, as a `warning`; when the token has a known format the fixer writes `` `Bearer ${process.env.NAME}` `` (the prefix is kept; the variable holds the token only), any other shape is left to you |
| `Authorization: "Basic <base64>"` whose value decodes to `user:password` (printable, a real password) | yes, as a `warning` (`SECRET_BASIC_AUTH`); the fixer leaves it to you |
| `Buffer.from("user:password").toString("base64")` or `btoa("user:password")` with plain quoted text | yes, as a `warning` (`SECRET_BASIC_AUTH`); left to you |
| `scheme://user:password@host` in a string | yes, as a `warning` (`SECRET_URL_CREDENTIAL`); left to you |
| `Basic ${token}`, `"Basic " + token`, `Basic` followed by words, a value that does not decode to `user:password`, a sample password (`password`, `admin`, `changeme`, the user name repeated) or a password shorter than 6 characters in `Buffer.from` or `btoa` | **no** |
| a Bearer token shorter than 20 characters | **no** (the minimum length keeps `"Missing Bearer token"` from matching) |
| a secret or an environment read in `tests/` (at any depth), `bench/`, `examples/`, `docs/`, `*.test.*` or `*.spec.*` | not as a blocking issue: weak matches and env reads are skipped, strong secrets are only a warning, and the fixer does not touch them |
| platform variables (`CI`, `GITHUB_ACTIONS`, `TERM`, `npm_config_*`, ...) | not reported (`PORT`, `HOST` and credential-like names still are) |
| a PEM header with no key material after it (a template with `${key}`) | not reported |
| a secret built from two strings (`"sk_live" + "..."`) | **no** |

These limits come from v1's line-based heuristics and pattern lists. v1 is not changed by agent-v2, so they stay until v1 improves.

- Line endings: files with `CRLF`, mixed endings, a BOM or no final newline are edited without changing any other line ending (covered by `tests/unit/agent-v2/fix/crlf.spec.ts`). A **new** `.env.example` is always created with `LF`; an existing one keeps its own endings.

### Speed

`plan` is fast; `fix` is slow on big projects because every accepted fix is verified by auditing a temporary copy. **Historical measurement, not reproducible by a single command** (there is no script for it in the repository). Measured once on a Linux sandbox with synthetic TypeScript projects of about 60 lines per file (wall time, 2 or 3 runs each, noise about 5-10%, so treat it as an order of magnitude):

| Files | `plan` | `fix --dry-run`, 5 fixes | `fix --dry-run`, 30 fixes | Peak memory |
|---|---|---|---|---|
| 100 | 0.3 s | 1.4 s | 2.8 s (only 13 fixes existed) | 183 MB |
| 400 | 0.6 s | 5.6 s | 32 s | 227 MB |
| 1500 | 3.4 s | 44 s | 240 s | 267 MB |

Before the audit results were reused, the same runs took 2.2 s, 10 s and 70-80 s for 5 fixes, and 5.8 s, 58 s and 420 s for 30 fixes: about 1.7x to 2.1x faster. The saving is only in propose mode (`fix` and `fix --dry-run`): the plan of each round and the verification baseline reuse the audit that was just done. `fix --apply` still audits everything, because it plans on the real project (with `.git` and `node_modules`), which a verification copy does not contain, and it was not proven that the two audits are equivalent. Each accepted fix now costs about 1 audit and one copy of the project (`node_modules`, `.git`, `dist` and `coverage` are not copied). Use `--max-fixes` to bound a run on a large project.

- The fixers are conservative: when a line is ambiguous (two literals, a template with `${}`, a multi-line key) they skip it.
- By default fixes are checked by the Muraqib audit only, not by your tests or a type-check (a moved secret is typed `string | undefined` and can break a strict build). Add `--verify-cmd "npm run type-check"` (see above) to reject such fixes, and run your own checks before merging.
- agent-v2 reads v1 code (the audit with its `secret-guard` and `env-docs-guard`, the file scanner, the Gemini helpers) but never changes it. `tests/unit/agent-v2/v1-contract.spec.ts` fails with a clear message if v1 changes one of those surfaces.

## Layout

```
src/agent-v2/
  planner.ts            rank issues with fixed rules
  explain/              optional Gemini explainer, redaction, cache, built-in text
  fix/                  verification loop, session (propose/apply), patch, fixers/
  ask/                  the model-driven loop, three tools, verdicts from the checks
  eval/                 evaluation projects and metrics (nine, one shaped like a backend)
  pr-description.ts     PR text from the verification result
  cli.ts, fix-cli.ts, pr-description-cli.ts
```

## Ignoring things

`plan`, `fix`, `pr-description` and `eval` can be told to leave code alone.

**Inline markers** (same convention as the v1 commit hook):

- A line containing `muraqib-ignore-secret` is skipped by `secret-guard`.
- A line containing `muraqib-ignore-env` is skipped by `env-docs-guard`. A variable whose every usage is on such lines is not reported; if it is also used on other lines it is still reported, at its first unmarked usage.

**`.muraqibignore`** at the project root uses gitignore syntax (`#` comments, blank lines, `dir/`, `**` globs, `!negation`; CRLF line endings and a UTF-8 BOM are accepted). Paths are matched relative to the project root with `/` separators, so it behaves the same on Windows. Example for this repository:

```
# detector patterns and examples, not real secrets
src/core/secret-detector.ts
src/core/secret-guard.ts
# env reads inside evaluation fixtures
src/agent-v2/eval/projects.ts
```

`.muraqibignore` is applied by the v1 audit itself (`collectAuditResults`), once, after every guard ran, so `muraqib audit`, `muraqib agent` and `muraqib-agent` all read it. Every issue whose file matches is dropped, so no fixer ever receives a step for it and verification (which re-audits temp copies) sees the same list. Guards such as `async-guard` still run on those files; their issues are filtered by file after they run. The audit JSON and the agent report carry an optional `ignored: { issues, files }` (only when something was hidden), and the text report prints `N issue(s) hidden by .muraqibignore`. As in gitignore, a file inside an ignored directory cannot be re-included with `!`; ignore the files (`dir/*`) instead. A missing or unreadable `.muraqibignore` is treated as empty.
