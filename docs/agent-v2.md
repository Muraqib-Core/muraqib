---
title: Agent v2
type: reference
created: 2026-11-04
updated: 2027-01-02
sources:
  - code: src/agent-v2/cli.ts
  - code: src/agent-v2/fix/suppress.ts
  - code: src/agent-v2/fix/report-style.ts
  - code: src/agent-v2/fix/fixers/tsconfig-flag.ts
  - code: src/agent-v2/fix/fixers/engines-node.ts
  - code: src/agent-v2/fix/engines-range.ts
  - code: src/agent-v2/fix/node-sources.ts
  - code: src/agent-v2/fix/fixers/env-loading.ts
  - code: src/agent-v2/fix/lint-gate.ts
  - code: src/agent-v2/fix/layers.ts
  - code: src/agent-v2/fix/check-steps.ts
  - code: src/agent-v2/fix/test-gate.ts
  - code: src/agent-v2/fix/capabilities.ts
  - code: src/agent-v2/fix/fixers/floating-promise.ts
  - code: src/agent-v2/fix/console-rule.ts
  - code: src/agent-v2/fix/fixers/secrets-to-env.ts
  - code: src/agent-v2/fix/fixers/literal-position.ts
  - code: src/core/env-docs-guard.ts
  - code: src/agent-v2/ai-fix/propose.ts
  - code: src/agent-v2/ai-fix/payload.ts
  - code: src/agent-v2/ai-fix/mask.ts
  - code: src/agent-v2/fix/command-check.ts
  - code: src/agent-v2/ai-fix/guardrails.ts
verified_at: 8fa2d0f
---

# 🛠️ Agent v2: ranked plan, verified fixes, optional Gemini

> Part of the [Muraqib documentation](../README.md). See also [ai.md](ai.md) and [cli.md](cli.md).

`muraqib-agent` is a separate command. **It detects nothing itself:** problems are found by the v1 audit (`muraqib`, read through `src/agent`, the read-only audit API for external AI agents) and `muraqib-agent` only plans, fixes (with verification), explains and writes the PR text. It turns the audit into an ordered plan and, for three problem types, into fixes that are proven by re-running the audit. Hardcoded secrets and undocumented environment variables are found by the v1 audit itself (`secret-guard`, `env-docs-guard`), which also reads `.muraqibignore`; the agent only plans and fixes them. In a monorepo, `env-docs-guard` judges a variable read inside an app against that app's own `.env.example` (searched up to 4 folders deep), and treats variables the platform provides (for example `INIT_CWD`, Vitest/Jest worker variables, Next.js, Vercel, Netlify, Cloudflare Pages and AWS Lambda ones) as documented-by-platform (`src/core/env-docs-guard.ts`, `PLATFORM_VARIABLES`, `readNestedExamples`). See [`src/agent-v2/README.md`](../src/agent-v2/README.md) for details and [`EVALUATION.md`](../src/agent-v2/EVALUATION.md) for measured results.

```bash
muraqib-agent run                        # the whole loop: plan, verified fixes, ONE question, apply on a new branch, re-audit, report
muraqib-agent run --dry-run              # stop after the verified list; nothing is written to the project
muraqib-agent plan                       # ranked list of what to fix first; offline, no LLM
muraqib-agent plan --explain --lang ar   # + a short explanation per step (Gemini if a key is set)
muraqib-agent fix                        # verified fixes; patch goes to the OS temp dir (path printed), project untouched
muraqib-agent fix --apply                # applies on a new branch, asking before each fix; no commit
muraqib-agent pr-description             # PR text written from the real verification result
muraqib-agent eval                       # fixer accuracy on eight built-in projects with known problems
muraqib-agent plan --osv --docker        # also list dependency advisories and Docker findings (network)
```

### `muraqib-agent run`: the one-command loop

1. **Audit and plan** (`--module`, `--all`, `--osv`, `--docker` as in `plan`): counts by severity, fixable against manual, hidden info items.
2. **Verify** every fix on a temporary copy with the same layers as `fix` (see [Verification layers](#verification-layers)): the accepted fixes are listed one per line with what was and was not checked, and a note when they change run-time behaviour (a secret read from `process.env`, a `.catch` that logs, an added `await`), and the rejected ones with the reason. A decision that needs a choice is asked in a terminal, or answered with `--choose` (a call outside an async function offers `async`, `catch` and `void`; inside a React hook callback such as `useEffect` the `async` option is not offered, because the callback must not be async, and the fixer points to `void` or `.catch()` instead, `src/agent-v2/fix/fixers/floating-promise.ts`).
3. **One question:** `Apply N accepted fix(es) on a new branch? [y/N]`. `--yes` skips it. With no terminal and no `--yes` it changes nothing and exits 2. `--dry-run` stops after step 2.
4. **Apply** with the same safety checks as `fix --apply` (git repository, clean working tree, a new branch `agent/fix-<time>`, never your current branch). It never commits, pushes or runs `git rm`.
5. **Re-audit the real project** and print before/after by severity, the fixes applied, any NEW issue (loudly, with the way back) and what is left for you with reasons (a tracked `.env`, secrets to rotate).

A Markdown report is written to a new file in the OS temp folder (path printed) or to `--report <file>`: summary, applied and rejected fixes, what is left, a before/after table, and the commands to review, keep and undo. `--pr-description` also prints the PR text. Exit codes: 0 completed (also when manual items remain or nothing was fixable), 1 error (audit failed, not a git repository, dirty tree, an accepted fix failed when applied, a new issue appeared), 2 usage error (bad option, missing folder, or no terminal and no `--yes`). `plan`, `fix` and `muraqib audit` are unchanged. Like `muraqib`, `muraqib-agent` replaces emoji and box-drawing characters with ASCII when `MURAQIB_ASCII=1`, or on Windows when its output is piped or redirected (`src/agent-v2/cli.ts`; the variable is described in [[cli]]).

### How the `fix` report is shown

`formatFixReport` (`fix/report.ts`) writes the plain text; in a terminal, `fix/report-style.ts` then wraps and colours it.

> ⚠️ Styling is applied only when the stream is a terminal. Piped output stays unwrapped, so scripts and tests can still match whole lines such as `Patch written to <path> (apply with: ...)`.

### Verification layers

A fix is checked by up to four layers, each on a temporary copy, before and after the fix. The report says per fix which ran, and the word **verified** is used only when all four ran and passed; a fix kept by fewer layers is **accepted** and carries a `not checked:` line for each layer that did not run. When the re-audit was the only layer that ran, the label is **accepted, re-audit only**, the `checked:` line ends with `only checked by re-audit: not type-checked, linted or tested`, and the counts say how many fixes that concerns. In propose mode a secret fix is not applied to the copy the tests run on, so its `tests` layer is `skipped`:

```
[accepted] Add .catch() to the fetch() chain in src/server.ts:5
   checked: audit ok, tsc ok, lint ok, tests skipped (no test script in package.json)

  not checked: tests (no test script in package.json) [1 of 1 fix]
```

Each fix's `checked:` line names every layer with its reason; the `not checked:` lines are printed once per layer and reason with how many fixes they concern, so a report of thirty fixes does not repeat them thirty times.

| Layer | What runs | Skipped when | Switch off |
|---|---|---|---|
| `audit` | the Muraqib audit: the issue is gone, no new issue appears | never | no |
| `tsc` | `tsc --noEmit` before and after **every** fix; a fix that adds errors is rejected (errors already there are not held against it) | no `tsconfig.json`, TypeScript not in `node_modules`, or the compiler cannot be measured (it does not run, or stops before it checks types: a syntax error, a removed tsconfig option) | `--no-tsc-gate` |
| `lint` | `npm run lint` when `package.json` has a `lint` script. Without one, the local ESLint or Biome (`eslint.config.*`, `.eslintrc*`, `eslintConfig`, `biome.json` **and** the binary in `node_modules/.bin`, run with `npx --no-install`) on only the files the fix changes. A fix that makes lint worse is rejected | no script and no linter, a config without its binary, a fix that changes no file the linter reads, or a lint whose problems cannot be counted on both sides | `--no-lint-gate` |
| `tests` | `npm test` once on the untouched project and once on the final tree after the batch of kept fixes (2 runs, `CI=1`, each limited by `--verify-timeout`, default 300 s); with `--verify-cmd` those commands are the test layer and run per fix | no `test` script (or npm's placeholder), the tests already fail before the fixes, no fix was kept | `--no-test-gate` |

Failing tests reject the **whole batch** in propose mode (the fixes were not tested one by one, so none can be blamed): they become `rejected`, the patch is withheld and the counts go back to the ones before any fix. In apply mode the files are already written, so they stay `applied`, the report says `WARNING`, and `fix --apply` exits 1. `run` tests the batch once in its dry-run step and carries that result to the apply step instead of testing again. The cost is printed before the run starts (`Test gate: "npm test" runs ... 2 runs, at most 300s each`) and the report ends with `tests: npm test passed before and after the kept fixes (2 runs, 14.3s, limit 300s each)` or `tests: not run (<reason>)`.

`pr-description` runs the same layers (with `--no-lint-gate`, `--no-tsc-gate`, `--no-test-gate` to leave one out) and its Testing section lists each layer as `checked, ok for N of M accepted fixes` or `NOT checked (<reason>)`; it no longer claims anything about layers that did not run.

`muraqib-agent plan --json` gains an optional `verification` object (`audit`, `tsc`, `lint`, `tests`, each `{ available, via?, reason? }`) saying what `fix` could check on this project. It is additive: the plan's `schemaVersion` stays `"1.0"`, readers that ignore unknown keys are unaffected, and the text output of `plan` is unchanged. In the programming API, `FixOutcome.checks` (`{ audit, tsc, lint, tests }`, each `{ status: "ok" | "failed" | "skipped", reason? }`) and `FixSessionResult.testGate` (`{ state, command?, reason?, output?, runs, durationMs, timeoutMs?, batchRejected? }`) are new optional fields.

`--osv` and `--docker` work on `plan`, `fix` and `pr-description`. They are off by default and switch on the v1 scan layer for the plan only; its issues are always `manual` and keep the scan layer's own advice. The re-audit that verifies a fix never uses them, so verification stays offline.

`engines.node` is derived, never guessed (`fix/node-sources.ts`, `decideEnginesRange` in `fix/engines-range.ts`). Read: `.nvmrc`, `.node-version`, `.tool-versions`, `volta.node`; Dockerfiles and compose files (project root and `docker/`); GitHub workflows (matrix included), `.travis.yml`, GitLab CI and CircleCI images; and the Node.js minimum of Vite and Next.js. The range is `>=` the lowest declared version (`node:12-alpine` with a CI matrix of 10, 12 and 14 gives `>=10.0.0`), or the dependency's own range when every declared version satisfies it. The item is left manual, with the reason, when nothing names a version, a declaration cannot be read (an unresolved variable, a file that does not parse), two kinds of source share no major version, or a declared version is too old for a dependency. No default is ever written.

A password in a seed or reset script (by file name, or run by a `db:seed` / `db:reset` package script) stays manual unless the script loads an env file itself: nothing else would set the variable when the script runs on its own. Elsewhere the variable is named after the neighbouring `userName`/`name` or the enclosing object when the key only says `password`, `secret` or `token`, and a project with no visible `.env` loader gets a warning (`fix/fixers/env-loading.ts`).

Client-side code stays manual: a secret in a file that ships to a browser or an app (React, Vue, Svelte or Angular files, `"use client"`, `frontend`/`client`/`web`/`public`/`mobile`/`ios`/`android` folders, `window`, `document`, `localStorage`, `import.meta.env`) is never moved to `process.env`, because an environment variable cannot protect it. `plan` says to move the call behind a server or API route and rotate the key.

A value the code compares with also stays manual: a password hash, or a name used with `===`, `!==`, `case` or `timingSafeEqual`. With the variable unset the comparison changes without any error.

> ⚠️ Only comparisons in the same file are seen. A constant exported and compared elsewhere is still offered as a fix, and the audit cannot tell that the behaviour changed (`silentChangeReason`, `src/agent-v2/fix/fixers/secrets-to-env.ts`).

Fixes: add a missing `await`; append a logging `.catch(...)` to a `.then()` chain that is a statement of its own (a returned, assigned, argument or ternary chain is left to you, and `plan` says why; where the project's ESLint `no-console` rule forbids `console.error` the handler uses `console.warn` if allowed, else the chain is left to you with that reason and the `catch` choice is not offered, see [[limitations]]); move a hardcoded secret to `process.env.NAME` (and document `NAME=` in `.env.example`); create or complete `.env.example`; add `engines.node` to `package.json` (text edit: indentation, CRLF and key order kept); enable `noImplicitAny` in `tsconfig.json` only when the project's own `tsc --noEmit` shows no new errors (otherwise `left manual: enabling noImplicitAny adds N errors`; `strict` is never changed; if `noImplicitAny` is not written in the file, the agent adds that one flag under the same check, and the `strict` finding stays). A fix is kept only if its issue disappears and no new issue appears. Fixes that remove a secret are never written to the patch file (a diff would contain the secret); they are applied only with `--apply`. `--offer-ignore-secret` (on `fix` and `run`, off by default) offers a `muraqib-ignore-secret` comment for a finding the plan calls a likely false positive; each one needs its own `[y/N]` (`--yes` does not answer it), and it is counted apart as `N findings suppressed with muraqib-ignore-secret (not fixed)`. `fix` ends with a before/after Summary, and `plan` hides info items unless you pass `--all`, and you must rotate the exposed secret.

> The config audit (`muraqib audit`, `config-guard`) suggests the same range the fixer would write: `suggestNodeEngines(projectRoot)` in `engines-range.ts` returns `{ range, derived, source }`, and the suggestion text names the dependency it came from, or says that the range is a default and not derived (`src/core/config-settings.ts`, `enginesSuggestion`).

> ⚠️ A config issue's setting is read from its title (`package.json › engines.node`), never from its tags: the agent layer sorts the tags alphabetically, so "the last tag" is not the setting. The code differs by rule set too: package.json rules are `CONFIG_MISSING_CONFIG`, tsconfig rules `CONFIG_UNSAFE_SETTING` (`src/agent-v2/fix/fixers/engines-node.ts`).

> ⚠️ In propose mode the working tree is a temporary copy without `node_modules`, so a fixer that needs the project's compiler must look for it in the real project (`originalRoot`). The compiler check links the real `node_modules` into its own copy and runs `node node_modules/typescript/bin/tsc`, not `npx`, so Windows `.cmd` shims never matter (`src/agent-v2/fix/command-check.ts`, `countErrors`). Not run on Windows in CI: only the command is built portably.

> ⚠️ Read workflow and compose YAML with the `failsafe` schema: the default one turns `node-version: 18.10` into the number 18.1 (`fix/node-sources.ts`).

> ⚠️ A suppression must never be counted as a fix. It lives in its own list on the session result (`suppressions`), not in `outcomes`, and `run --yes` must not answer its question: both rules keep a better score from being bought by hiding findings (`src/agent-v2/fix/suppress.ts`, `session.ts`).

## Optional: Gemini explanations (free key)

Gemini is optional and has two separate uses. `plan --explain` only writes explanations (it never edits code and sends no code). `fix --ai-fix` / `run --ai-fix` is the one place Gemini proposes code: see [Optional: AI-written type annotations](#optional-ai-written-type-annotations---ai-fix). Without a key you get the same plan with built-in explanations, and nothing is sent unless you pass a flag.

1. **Get a key:** open [Google AI Studio](https://aistudio.google.com/apikey), sign in with a Google account, choose **Create API key**, and copy it. The free tier has usage limits set by Google (they change; check AI Studio). On the free tier Google may use submitted content to improve its products; `--explain` sends only redacted issue metadata (code, severity, file, line, a redacted description), never file contents. `--ai-fix` is different and sends code lines; see below.
2. **Install the optional package** in the project where you run Muraqib: `npm i @google/genai`.
3. **Put the key in an environment variable, never in a file:**
   ```bash
   # macOS / Linux: this terminal session only (`read -s` keeps it off the screen and out of shell history)
   printf "Gemini key: "; read -rs GEMINI_API_KEY; echo; export GEMINI_API_KEY
   # Windows PowerShell
   $env:GEMINI_API_KEY = "<your key>"
   ```
   `GOOGLE_API_KEY` also works. Muraqib reads only the process environment, not `.env` files. To keep the key across sessions, set it in your OS or shell profile, not in the repository.
4. **Run and check:** `muraqib-agent plan --explain --lang ar`. The last lines should read `Explanations: llm (gemini-flash-lite-latest, 1 request(s), ...)`. A second run reads `cached` and makes 0 requests. If it says `fallback`, the note below it tells you why (no key, package missing, rate limit reached, or a request error).

Limits: one batched request for the top 10 steps (`--explain-top`), at most 3 requests per run, up to 2 retries after HTTP 429 or 503 (temporary overload), results cached in `~/.cache/muraqib-agent`. The default model is the alias `gemini-flash-lite-latest`, because Google retires named models (a retired model answers HTTP 404 even while it is still listed). To try another one without editing code: `$env:MURAQIB_AI_MODEL = "gemini-3.5-flash"` (PowerShell) or `export MURAQIB_AI_MODEL=gemini-3.5-flash` (`MURAQIB_AGENT_MODEL` is the older name and still works). The model list is shared with `audit --ai-advisory` and lives in `src/ai/model-config.ts`. Never commit your key or paste it into issues or chats.

If it prints `fallback`, the `Note:` line under it gives the reason (no key, package missing, retired model, key rejected, temporary overload, network). The full table and the commands to check which models your key can use are in [`src/agent-v2/README.md`](../src/agent-v2/README.md#if-it-says-fallback). A real-key run has been checked once by hand; see [`EVALUATION.md`](../src/agent-v2/EVALUATION.md) for what is and is not measured.

## Optional: AI-written type annotations (`--ai-fix`)

Off by default. It acts on one case: turning on `noImplicitAny` (changing `false` to `true`, or adding it when only `"strict": false` is written) was tried and left manual because it adds compiler errors. `fix --ai-fix` and `run --ai-fix` then ask Gemini for a type annotation at each place the compiler complains (at most 10 places; more stays manual).

**What leaves your machine:** for each place, the error line with 3 lines of code around it, the compiler message and the file path, in one request. The content of every string, template, regex, JSX text, long number (6+ characters) and comment is replaced by a token such as `__MQ1__`, also string literal types in the compiler messages; the tokens are swapped back on your machine, and a reply that changes one is discarded. The rest is redacted by pattern; if a secret is still found, or the error line is longer than 200 characters, is in a `.d.ts` file or looks like it holds a secret, nothing is sent. No other file and no `.env` is sent. A one-time notice on stderr names the files and says that on the Gemini free tier Google may use submitted data to improve its products. `--ai-fix --dry-run` prints the exact request and sends nothing, with or without a key.

**What it will not keep:** the flag change plus the annotations are checked as one unit on a temporary copy. The audit must stay clean, `tsc --noEmit` must report no more errors than before, the project's own `npm run lint` must not get worse (when it has a lint script), and the project's tests (`npm test`, or the `--verify-cmd` commands) must pass, with tests that already fail counting as a refusal. An edit is refused outright if it changes anything but inserting a type on the line it was sent, adds `any`, `as any`, `@ts-ignore`, `@ts-expect-error`, `eslint-disable` or more than 80 characters, or refers to a line that was not sent. In apply mode you still answer the usual `[y/N]`; changes stay uncommitted on the new branch.

**When it cannot run** (no `GEMINI_API_KEY`, no test command, every model answering HTTP 404, a failed request) the report has an `AI fix (--ai-fix)` section starting with `FAILED:` and the command exits `1`: a requested step that did nothing is never a quiet success. The default model alias can answer 404 (Google retires models); then the other names in `src/ai/model-config.ts` are tried, and when they all answer 404 the key's live model list is asked (the report notes `found in your key's live model list`), unless `MURAQIB_AI_MODEL` (or `MURAQIB_AGENT_MODEL`) is set, which is never replaced. The fallback names are unverified guesses: they were not checked against the live service.

> ⚠️ `--ai-fix` is the only code path that sends source lines to a model. Any change to `ai-fix/payload.ts` must keep the redaction, the secret gate and the size caps in `ai-fix/config.ts`, and the notice in `src/ai/gemini-client.ts` must name whatever is added (`tests/unit/agent-v2/ai-fix`).

> ⚠️ The guardrails are a filter, not a proof. A patch that passes them can still be wrong in a way the tests do not see: the report marks AI-written lines with a warning, read them before you commit.

> ⚠️ A layer that did not run is reported as skipped with its reason, never as passed: do not add a code path that leaves `FixOutcome.checks` unset on a kept fix, and do not call a fix "verified" unless `fullyVerified(checks)` (`src/agent-v2/fix/layers.ts`) says so.

> ⚠️ `fix` and `run` execute the project's own code (`tsc`, its `lint` and `test` scripts, `--verify-cmd`), also with `--dry-run`: use them only on projects you trust. Variables that look like credentials (token, secret, password, private/API/access key, credential and similar names, or a URL with a password; proxy variables excepted) are removed from the environment of those commands, but the code can still read your files (for example `~/.npmrc` or `~/.aws`). A test suite that needs such a variable fails before the fix, so it cannot judge it.

> ⚠️ Literal hiding (`ai-fix/mask.ts`) uses Muraqib's own `typescript`, never the audited project's. A file that does not parse is not sent.

> ⚠️ The lint gate runs `npm run lint` on a copy of the tree, so a lint that reads files outside the project or needs a build step may fail before and after for reasons unrelated to the fix. That case is reported as "could not be compared", never as a rejection: do not turn it into one without a way to tell a broken lint from a worse one.

> ⚠️ A fixer that replaces text found line by line must check where it sits in the syntax tree: `type K = "..."` became `process.env.NAME`, which parses, so only `tsc` could reject it and a project without it got broken code (`src/agent-v2/fix/fixers/literal-position.ts`).
