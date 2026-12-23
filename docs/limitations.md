---
title: Limitations
type: reference
created: 2026-12-16
updated: 2026-12-23
sources:
  - code: src/ai/advisor.ts
  - code: src/ai/fallback.ts
  - code: src/ai/safe-metadata.ts
  - code: src/core/memory-guard.ts
  - code: src/core/performance/image-guard.ts
  - code: src/core/audit-exit-code.ts
  - code: src/core/helpers/type-only-cycles.ts
  - code: src/core/async-guard.ts
  - code: src/utils/known-example-values.ts
  - code: src/utils/non-production-path.ts
  - code: validation/triage-current.csv
  - code: src/utils/jsx-text.ts
  - code: src/scan/scanners/docker/image-engine.ts
  - code: src/scan/config/osv.config.ts
  - code: .github/workflows/ci.yml
  - code: src/shared/paths.ts
  - code: src/agent-v2/fix/fixers/tsconfig-flag.ts
  - code: src/agent-v2/fix/fixers/engines-node.ts
  - code: src/agent-v2/fix/suppress.ts
  - code: src/agent-v2/ai-fix/payload.ts
verified_at: fde0ad3
---

# Limitations

> Part of the [Muraqib documentation](../README.md). The README keeps the five that matter most; this page is the full list. Each item names the file that shows it.

## What the checks can and cannot see

- **Regex analysis, not data flow, by default.** `security-patterns-guard` is a lexical check; the opt-in `sql-injection-guard` follows values inside one function ([[sql-injection]]). A value that reaches `eval`, a shell command or SQL through a function parameter, another function or another file is not seen. The rules and what they miss are listed in [[guards]].
- **Languages.** Node, TypeScript and JavaScript only. Vue, Svelte and Angular templates and other languages are not analysed. React has one rule (`REACT_ASYNC_EFFECT`, `src/core/react-guard.ts`).
- **Plain JavaScript is partial.** `async-guard` reads `.js`, `.mjs` and `.cjs` with every rule except `ASYNC_CALLBACK_HELL` (an `error` rule is a warning there; trial on 7 public projects gave 3 findings, all real, so the sample is small). `dead-code-guard` reads `.ts`, `.tsx`, `.mts`, `.cts` and `.jsx` only, and `react-guard` reads `.tsx` and `.jsx` only: components written in `.js` are not checked. The report says what was left out (`N .js file(s) not analysed by dead-code-guard`), and the exit code does not change.
- **Skipped files.** Files over 1 MB, with a line over 2,000 characters, unreadable or not UTF-8 are counted in the report as skipped, not analysed.
- **False positives exist, and no general rate is known.** On 8 pinned public repositories every critical, error and warning finding was labelled by hand: 3 of 46 findings are false positives and 16 are unclear after the second round of fixes (45% false, 34 of 76, before it; [[validation]]). That is one corpus, one labeler who also wrote the fixes, and a corpus the fixes were tuned on, so it is not a rate for other projects; the 27% that was measured elsewhere is not reproduced or explained by it. Examples that remain: `ASYNC_CALLBACK_HELL` on a function that is called once inside a pipeline, and a tracked example `.env` holding a placeholder secret. Known example keys (AWS, Stripe and GitHub documentation values) and obvious placeholders are skipped by `secret-guard` (`src/utils/known-example-values.ts`); a key in that format that is not in the registry is still reported, and `muraqib-ignore-secret` on the line silences the rest. `sample/`, `examples/` and a top-level `integration/` folder count as non-production paths, so weak secrets there are skipped; a project that ships code from such a folder will not get them reported.
- **Circular-import detection judges type-only cycles with Muraqib's own TypeScript, not yours.** Each candidate cycle is checked with `ts.transpileModule` of the `typescript` 6 that is installed with `@muraqib/core` and with the options of the nearest `tsconfig.json`, and is dropped when that compiler would erase one of its imports (`src/core/helpers/type-only-cycles.ts`). Nothing is loaded from the audited project: its `typescript` is code, and loading it would run that code during an audit. The tsconfig files (`extends` chain included) are only read as data. If your build uses a different TypeScript version (7, for example) or another compiler that elides imports differently, the result can differ from your build. A `tsconfig.json` that cannot be read, or extends a package that is not installed, is ignored: Muraqib then assumes default options, except that a decorated file keeps the imports its metadata may name. JavaScript files and files that cannot be transpiled always count as runtime imports, and a cycle through a lazy `import()` is reported. With `verbatimModuleSyntax` or decorator metadata the import stays, so the cycle stays too.

> ⚠️ Never `require` or `import` anything resolved from the audited project (`src/core/helpers/type-only-cycles.ts`): that runs its code during an audit. The extension bundle gets `typescript` through `extension/scripts/bundled-typescript.cjs`, because it ships without `node_modules`; removing that `inject` silently turns the cycle filter off there.

- **`ASYNC_CALLBACK_HELL` is a one-line heuristic, not a nesting measure.** It needs three closing parentheses and a `callback` or `cb` handed on or called with arguments on the same line. Not reported: an arrow that is only a forwarding call (`(...args) => callback(type, ...args)`, `x => callback(null, x)`), and a `callback` that is the arrow's only parameter. Other shapes that merely mention the callback (for example `callback(data, ack)` inside `defer(() => ...)`) can still be reported without any nesting; 2 such lines remain in the validation corpus ([[validation]]).
- **The default text report shows a ranked slice, not every finding.** It stays within 60 lines before its footer, so on a large project it lists the worst rules (critical and error first) and counts the rest in one closing line; `--all` lists everything and `--max-lines <n>` moves the limit. "Fix first" shows one finding per rule, ranked by severity, confidence and production-over-test code (`src/cli/text-report.ts`); it is a reading order, not a measured impact, and it does not change the score or the exit code. The text report also merges one cause reported twice (a cycle seen from each of its files; the same rule at the same file and line from two guards). A cause that two guards report under different codes or at different lines is not recognised and appears twice. The other formats are never merged or shortened.
- **Recall was not measured on real projects.** Detection of the seeded flaws in `examples/demo-app` is tested; how many real problems a rule misses in other projects is unknown.
- **Duplicate packages are reported as `info`.** Several versions of one package in a lock file are normal in lock files and monorepos, so `DEPENDENCY_DUPLICATE_PACKAGE` does not affect the score, and fails the run only with `--fail-on info`.
- **A bare call to your own async function inside `useEffect` or a JSX handler is not reported in `.tsx`/`.jsx`.** `async-guard` does resolve relative imports (`import { fetchUsers } from './api'` where `api` declares `export async function fetchUsers`) and reports the dropped call in `.ts` files, with the advice `void fetchUsers()` or `.catch(...)`. In `.tsx`/`.jsx` (and `.mts`/`.cts`) a local or imported async function called bare in a non-async callback is left unreported on purpose, because fire-and-forget calls are common there; the tests `async-guard-extensions.spec.ts` and `async-advice-matrix.spec.ts` pin this. Certain promises (`fetch`, `axios`, `new Promise`, `.then()` chains) are reported in every extension, and in a non-async callback the advice is `void call()` or `.catch(handleError)`, never "make it async".
- **`async-guard` is line based.** On a single file of tens of thousands of lines it slows down more than linearly.
- **A scan budget limits JSX masking in pathological files.** `src/utils/jsx-text.ts` counts the work it spends on opening tags that turn out not to be JSX. In a single file with a very large number of failed JSX starts (roughly 200 or more generic arrows, or similar `<T>` patterns right after `=`), the budget (32 x file length + 200,000 characters) is used up, and every later `<` in that file is treated as not JSX. JSX text after that point is not masked, so an apostrophe or `//` in it can again confuse the line-based rules.
- **Very deep JSX nesting can overflow the stack.** The JSX scanner is recursive; around 8,000 nested levels it throws `RangeError: Maximum call stack size exceeded` (found during testing, and older than the budget). Real code does not nest that deeply.

## Guards that measure the machine

- **`memory-guard` measures its own process.** It reads `process.memoryUsage()` (`src/core/memory-guard.ts:82`), so it reports the memory of the Muraqib run, not of your application.
- **`image-guard` paths are relative to the working directory.** The folder to scan is `--project`/`--path` (it reaches the guard through `targetPath`, `src/cli/workflow.ts:107`), but each reported file path is made relative to `process.cwd()` (`src/core/performance/image-guard.ts:58`). Run from another directory and the paths in the report start with `../`. Without a target the scan root is the working directory (`:71`).
- **URL-based guards need a live server.** `security-guard`, network latency and the HTTP checks probe a URL; the default is `http://localhost:3000` (`src/cli/workflow.ts:290`). With nothing listening, the HTTP optimizer reports an unreachable URL as an error rather than a pass. `npm run audit` assumes such a server ([[development]]).

## External tools and network

- **Docker.** `--docker` runs the `docker` binary (`src/scan/scanners/docker/docker-shared.ts:21`); image checks with `--docker-native` also run `trivy` (`src/scan/scanners/docker/image-engine.ts:87`). Both must be installed.
- **`--docker`, `--env` and `--engine` turn on the scan layer** (`src/cli/commands.ts:158`), the same layer as `--osv`, so they also query OSV and need network access. A default `muraqib audit` does not use it.
- **`--osv` needs the network.** It queries `https://api.osv.dev` (`src/scan/config/osv.config.ts:1`; the URL can be overridden by `OSV_API_URL`). Offline, the scan is incomplete.
- **The Gemini model names are guesses that can go stale.** The default alias answered HTTP 404 for a real key. Every AI feature now tries the same list on a 404 (default, then two fallback names that were never checked against the live service) and stops at the first model that answers. `audit --ai-advisory` prints a warning on stderr when it produced no advice (model, reason, and to set `MURAQIB_AI_MODEL`); it used to fail silently. A model you name with `MURAQIB_AI_MODEL` (or the older `MURAQIB_AGENT_MODEL`) is the only one asked. No real Gemini call was made while writing this: the behaviour was checked against a local fake server and mocks.
- **Gemini features are optional.** `--ai-advisory`, `muraqib-agent ... --explain` and `muraqib-agent ... --ai-fix` need `@google/genai`, an API key and network access. Without them the audit still runs.

## What is sent to Gemini

All three AI features are opt-in and need `@google/genai` and a key. `--ai-advisory` and `muraqib-agent --explain` never send file contents or `.env` values; `muraqib-agent fix --ai-fix` is the exception and sends lines of code (see the table). `--ai-advisory` also never sends file paths; `muraqib-agent --explain` sends the file path and line number of each finding (see the table). A key is read from `GEMINI_API_KEY`, or `GOOGLE_API_KEY` as a legacy alias (`src/ai/advisor.ts`, `resolveApiKey`); with `--ai-advisory` and no key, one line on stderr says the advisory was skipped.

| Flag | Sent | Not sent |
|---|---|---|
| `--ai-advisory`, request 1 (`src/ai/fallback.ts`, only when the `.env` has variables the schema does not know) | Variable name, a classification, and the flags `hasCredentials` and `formatValid` | The value and its length |
| `--ai-advisory`, request 2 (`src/ai/advisor.ts`, only when there are findings in the security category) | For each finding: source, title, message and recommendation after redaction; dependency and devDependency names; a version or range only when it is plain semver (`^1.2.3`, `~1.2`, `>=1 <2`), otherwise `[redacted]`; OS, architecture and Node version | File, line and evidence of a finding; URLs, git refs and paths used as dependency specs |
| `muraqib-agent --explain` (`buildPrompt`, `src/agent-v2/explain/explainer.ts:50`) | For each of the top steps: issue id, code, severity, fix class, file path and line number (`file`, `line`, as the plan has them), title, and `detail`, the finding's message after redaction (`src/agent-v2/planner.ts:61`). No code snippet is sent ([[agent-v2]]) | File contents and snippets, the recommendation and the ranking reasons |
| `muraqib-agent fix --ai-fix` / `run --ai-fix` (`src/agent-v2/ai-fix/payload.ts`, only when `noImplicitAny` was rejected for adding errors, at most 10 places) | For each place: the file path, the error line plus 3 lines of code on each side, and the compiler message, after redaction. The model's reply may change only the error line | Any other file, `.env` files, `.d.ts` files, lines over 200 characters, a place whose line looks like a secret (then nothing at all is sent), anything with `--dry-run` (it prints the request instead) |

- **Redaction.** `redactSecretsInText` (`src/ai/safe-metadata.ts`) replaces URL credentials, bearer and basic tokens, JWTs, private keys, AWS, GitHub, GitLab, npm, Slack, Stripe, OpenAI-style and Google keys, and `password=`-style assignments. It is pattern based: a secret in a format it does not know is not removed.
- **Abort gate.** After redaction the final payload is checked with the secret detector (`payloadContainsSecret`). If anything still looks like a secret, nothing is sent, one line on stderr says so, and the audit result and exit code are unchanged. `muraqib-agent --explain` has its own gate (`src/agent-v2/explain/explainer.ts`).
- **Notice.** Before the first request of each AI feature in a run, one line on stderr names what that feature sends: `--ai-advisory` and `muraqib-agent --explain` each have their own wording, because they send different data, and each prints at most once per process. `--explain` prints it only when a request will be made (not without a key, with nothing to explain, when every step comes from the cache, or when the secret gate aborts). There is no prompt, so CI and non-interactive runs are not blocked, and stdout and exit codes are unchanged.
- **Opt-in.** Nothing is sent unless you pass `--ai-advisory` (or pick it in the interactive menu), run `muraqib-agent --explain` or pass `--ai-fix`. `--ai-fix` also needs a test command (`npm test` or `--verify-cmd`) before anything is sent, and `--ai-fix --dry-run` shows the request without sending it.

**Residual risk.** Redaction is a list of regex patterns plus a final secret check, so a secret in a format neither knows can still be sent. Finding titles and messages, and dependency names, can reveal project structure (image names, package names, versions) even when no value is sent. On Google's free tier, submitted content may be used to improve its products (see [[agent-v2]]); use a paid key if that is not acceptable. This matters most for `--ai-fix`, which sends source code: the secret check is pattern based, so a secret in an unknown format on an error line or next to it could be sent.

> ⚠️ Anything added to a finding's `message`, `title` or `recommendation` in the security category, or to the dependency map, leaves the machine with `--ai-advisory`. Keep those fields free of file contents and values, and extend `tests/unit/ai/advisor.spec.ts` when the payload changes.

- **Model names are guesses; discovery is untested against the real service.** When the built-in Gemini names all answer 404, Muraqib reads your key's model list and picks the best `generateContent` model (prefers `flash`, `-latest`), and caches it for 24 hours. This is covered by mocks and a local fake server only: no run with a real key has been made, so the ranking has not been seen against Google's real list. A model you name in `MURAQIB_AI_MODEL` is never replaced. `muraqib ai doctor` shows what your key can use; the opt-in `ai-smoke` workflow needs a `GEMINI_API_KEY` repository secret to run it nightly. See [[ai]].

## Platforms

- **Linux is the platform with proven runs.** CI runs the full suite on Linux with Node 20.12 and 22 (`.github/workflows/ci.yml`).
- **Windows and macOS: expected to work; CI added; not yet observed green.** A `cross-platform` job runs type-check, build, the full `npm test` and an audit smoke test on `windows-latest` (Node 22 only, because npm cannot install rolldown's Windows binding on Node 20.12.0) and `macos-latest` (Node 22 only: npm misses the rolldown binding on 20.12.0 there, as the first real run showed). No one has seen it pass on a real Windows machine, and lint is not run there. The Windows fixes were checked on Linux with `path.win32` and a fake `platform`. The list of hazards found and fixed is in [[windows]].
- **Windows consoles:** emoji and box characters are replaced with ASCII when the output is piped (`MURAQIB_ASCII=1` forces it, `0` disables it); a `--output` file is UTF-8 without a byte order mark. Git hooks need Git for Windows' `sh`.

## Exit codes

- **Warnings do not fail the run by default.** The default `--fail-on error` makes exit `1` need a critical or error finding; `--fail-on warning` (or `--fail-on-warning`) adds warnings, `--fail-on critical` drops errors (`src/core/audit-exit-code.ts`). `--fail-on info` fails on any finding, so one new informational item breaks the build; it is accepted but not a useful gate. `--fail-on` is rejected with exit `2` next to the workflow-runner flags (`--skip-<module>`, `--url`, `--path`, `--upgrade`, `--safe`, `--presets`, `--schedule`, `--silent`), which judge whole modules and have no severity levels; `--fail-on-warning` is silently ignored there, as before. In the agent tool, an invalid `failOn` returns `{ ok: false, error }` instead of falling back to `error`. `--fail-on` does not change the pre-commit and pre-push hooks, which block on their own security rules (`src/hooks/run.ts`). `npm run self-audit` therefore exits `0` while reporting warnings and info items.
- **A guard crash exits `1`**: it is reported as a `GUARD_ERROR` of severity error.
- **An unknown option or command exits `2`** and nothing is audited (`src/cli/args.ts`, `assertKnownArguments`). A value after `--format` is not checked: `--format xml` is still ignored and the text report is printed. `muraqib hook ...` parses its own options and does not use this check.

## The fixer, `muraqib-agent fix`

- **`--ai-fix` is narrow and its default model can 404.** It only works on a `noImplicitAny` change the compiler rejected, for at most 10 places in `.ts`/`.tsx`/`.mts`/`.cts` files, and keeps a patch only if `tsc` and your tests pass; it cannot prove the annotations are the right types. The fallback model names (`gemini-flash-latest`, `gemini-3.5-flash`; one list for every AI feature, `src/ai/model-config.ts`) were not checked against the live service and Windows was not tested. A `strict` finding is never changed, but when `noImplicitAny` is not written in `tsconfig.json` the agent adds `"noImplicitAny": true` on its own (with the same compiler check and, with `--ai-fix`, the same AI step); the `strict` finding then stays, and the report says so. Only a multi-line `compilerOptions` is edited.

- **Verification ignores memory and latency.** `memory-guard` and `network-latency-guard` findings are left out when checking that a fix introduced nothing new, because they measure the machine. A fix that made memory worse would not be caught.
- **The `.catch()` fix only logs.** `ASYNC_THEN_WITHOUT_CATCH` is repaired by appending a `.catch()` that calls `console.error`; it does not retry or rethrow. In a script, the program no longer ends with an error code.
- **Secrets in client code stay manual**, and an exposed `.env` is added to `.gitignore` only when git does not track it. Rotate any secret that was committed.
- **The `tsconfig` flip is judged by your compiler, so it needs one.** `noImplicitAny` is tried only when the project has `node_modules/typescript` (a monorepo that hoists it to a parent folder gets a manual step with that reason) and is kept only when `tsc --noEmit` prints no more errors than before. Never `strict`. Only a flag written as `false` is reported by the audit, so a project that omits it is not offered the step.
- **The `engines.node` range is derived from a short table, not from your code.** Only Vite and Next.js are known; for any other project the fixer writes a fixed `>=18.0.0` and the plan marks it `(fallback)`. No check proves the project runs on the range it writes; check it.
- **The lint gate only counts what it can read.** Problems are read from ESLint's and Biome's summary lines; for any other linter a pass-to-fail change is caught but a rise in a count is not, and a lint that cannot be counted on both sides is not held against a fix (the report says so). With a `lint` script it runs the whole `npm run lint` twice per fix, so a slow lint slows `fix`; `--no-lint-gate` skips it. Without a `lint` script it runs the local ESLint/Biome on only the changed files: it needs a config AND the binary in `node_modules/.bin` (nothing is downloaded), and a rule that depends on other files (for example import cycles) is not judged on the changed file alone.
- **"Verified" means four layers ran, and most projects have fewer.** A fix is called verified only when the audit, `tsc`, lint and tests all ran and passed; otherwise it is `accepted` and the report lists each layer as `not checked` with the reason (no `tsconfig.json`, no local TypeScript, no linter, no test script). The build (`npm run build`) is never run. The audit and `tsc` run per fix; the tests do not (see next item).
- **The tests judge the batch, not each fix.** `npm test` runs twice per session (untouched project, then the final tree after every kept fix; default limit 300 s each, `--verify-timeout` changes it, `--no-test-gate` skips it). When they fail after the fixes, the whole batch is rejected in propose mode because no fix is tested alone, and in apply mode the files are already written and only the report and exit code 1 say so. Tests that already fail before the fixes judge nothing and are reported as skipped. A suite that watches files may hang until the timeout: `CI=1` is set, but a runner that ignores it is not handled.
- **`tsc` runs twice per fix, for every fix.** The cost is two full type-checks per kept or rejected fix, so a big TypeScript project slows `fix` (`--max-fixes`, `--no-tsc-gate`). It uses the project's own TypeScript at `node_modules/typescript` (not a hoisted one). It counts `error TS` lines: a fix that moves an error without adding one is not caught.
- **Windows and the new layers are untested.** The tsc, linter and test layers are exercised on Linux only; the linter file list quotes names for a POSIX shell and refuses names with shell metacharacters (those files are not linted).
- **`--offer-ignore-secret` hides, it does not fix.** It covers only the findings the plan calls a likely false positive, needs a typed `y` for each at a terminal (`run --yes` never answers it), and `SEC_WEAK_SECRET` is not covered (its marker is `muraqib-ignore-security`, and it is a real weakness, not a false positive).
- **Cost grows with the number of fixes**: every fix re-audits the project, so use `--max-fixes <n>` on large projects.

## The demo

- **`examples/demo-app` is intentionally not buildable.** `express`, `db` and the API it calls do not exist there. Its only job is to be audited (see its README).
