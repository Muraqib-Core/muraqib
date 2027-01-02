# Work log

Append-only. Newest entries at the bottom.

---

## [2026-11-04] setup | docs/ wiki scaffolded

- Categories: concepts - architecture - subsystems - decisions - reference - operations - history
- Baseline commit: `9568a6b`
- Created: `docs/{CLAUDE,index,log}.md`, `raw/`, 4 `.claude/commands/docs-*`,
  and `.claude/scripts/docs-lint.py`

## [2026-11-04] seed | grow mode

- Started in grow mode; wrote [[cli-routing]] and [[ci-commit-identity]] from the code just refactored.

## [2026-11-04] lint | wiki cleanup

- Gave the hand-written docs pages wiki frontmatter and linked them from the index; renamed the CLI wiki page to [[cli-routing]] to avoid clashing with the `cli` user doc.

## [2026-12-16] sync | stale pages brought up to date

- Moved `verified_at` after reading the code diffs: [[install]], [[agent-v2]], [[ci]], [[ci-commit-identity]], [[ai]], [[cli]], [[guards]], [[webview]], [[testing]], [[REFERENCE]].
- Prose fixed: [[testing]] (specs under `src/`), [[guards]] (`statusForIssues`), [[ci]] (the scorecard image is an illustration), [[development]] (scripts, test coverage claim, project structure), [[cli-routing]] (`--skip-modules` versus the legacy `--skip-<module>` flags, hidden, skipped and not-analysed lines).
- New pages: [[limitations]], [[README.ar]].

## [2026-12-16] new | real-project validation

- New page: [[validation]]. Sources are the new `validation/` folder (corpus pinned by SHA, runner, offline check, 60-finding triage).
- Index: linked under operations.

## [2026-12-16] update | type-only filter compiler lookup

- Prose fixed: [[limitations]] (compiler lookup, supported setups, TypeScript 7 alone, future work), [[install]] (new section on TypeScript for type-only filtering). [[validation]] checked against the code: still accurate.

## [2026-12-18] update | agent-v2: engines.node, tsconfig flag, optional suppression

- Prose changed: [[agent-v2]] (the fixes, `--offer-ignore-secret`), [[limitations]] (the fixer section: compiler needed for the tsconfig flip, suggested engines range, suppression hides and does not fix). The Gemini pages are unchanged here: nothing in this part sends code.

## [2026-12-18] update | agent-v2: --ai-fix sends code

- Prose changed: [[agent-v2]] (new section on `--ai-fix`), [[limitations]] (what is sent to Gemini now has a row for code snippets, the opt-in and residual-risk text, the fixer section), [[ai]] (pointer). Every page that said Gemini never edits code or never sends file contents now says that holds for `--explain` and `--ai-advisory` only.


## [2026-12-20] sync | stale pages re-verified against main

- Prose fixed: [[README.ar]] (`--ai-fix` sends code, the per-feature AI notice), [[limitations]] (`typescript` is now a Muraqib dependency, not used for the cycle filter), [[cli-routing]] (ASCII fallback step, module states, severity key, info grouping with `--all`, `--format sarif`, shifted line numbers), [[guards]] (`issuesFromFindings`).
- Checked, `verified_at` only: [[agent-v2]], [[cli]], [[install]], [[development]], [[sql-injection]] (probed against the analyzer), [[validation]], [[ai]].

## [2026-12-20] update | Windows support audit

- New page: [[windows]] (hazards found and fixed, CI status, unknowns). Prose changed: [[limitations]] (platforms), [[install]], [[ci]], `index.md`. Windows is described as expected to work, with a CI job added and not yet observed green.

## [2026-12-20] update | text report: Fix first, grouped by rule, line budget

- Prose changed: [[cli]] (new flags `--max-lines`, `--quiet`, new `--all` meaning, "Reading the text report"), [[limitations]] (the default report is a ranked slice, what is merged), [[cli-routing]] (where the layout lives).

## [2026-12-21] update | `--fail-on <level>`

- Prose changed: [[cli]] (flag, exit codes), [[ci]] (new "Choosing what fails the build"), [[limitations]] (exit codes), [[install]]. New CLI flag `--fail-on critical|error|warning|info`; `--fail-on-warning` kept as a synonym, the stricter wins; exit 3 still takes precedence. Hooks unchanged on purpose: they block on their own security rules.

## [2026-12-21] update | decisions and custom guards

- New pages in `decisions/`: [[guards-extend-baseguard]], [[ai-is-opt-in-and-never-breaks-the-audit]], [[redact-then-gate-before-sending]]. Prose changed: [[guards]] (running your own guard through `AuditOrchestrator`), `index.md`. New option `OrchestratorConfig.customGuards` and `GuardFactory.registerGuard`. The missing-key warning for `--ai-advisory` was checked: it already exists in `AuditRunner`, so nothing was added.

## [2026-12-23] update | agent-v2: hide literals in --ai-fix, strip credentials from project commands

- Prose changed: [[agent-v2]], [[limitations]], [[README.ar]], [[redact-then-gate-before-sending]]. `--ai-fix` replaces literal and comment contents with tokens; `fix`/`run` remove credential-like variables from the commands they run and print a trust notice.

## [2026-12-23] update | type-only filter uses Muraqib's own TypeScript

- Prose changed: [[limitations]], [[install]], [[validation]]. The cycle filter never loads a compiler from the audited project; `VALIDATION_TYPESCRIPT` was removed from `validation/run.sh`.

## [2026-12-22] sync | stale pages brought up to date

- Prose fixed: [[README.ar]] (platform bullet, `muraqib ai doctor`), [[agent-v2]] (floating-promise choices, env-docs-guard, `--ai-fix` live model list), [[ci]] (`cross-platform` and `action-smoke` jobs), [[development]] (`npm run precision`), [[testing]] (`runManager`, realpath trap), [[cli-routing]] (`ai` route, `--fail-on` and baseline checks, `runCommand`), [[git-hooks]] (citations), [[ci-commit-identity]] and [[validation]] (commits missing from history marked unverified).
- Moved `verified_at` only: [[install]], [[ai]], [[cli]], [[webview]], [[sql-injection]].
- [[windows]] gained five unverified-on-Windows items (Ctrl+C in resolve, real Gemini, `--ai-fix --dry-run`, piped output, Docker).

## [2026-12-22] update | causes of past publish failures

- Prose changed: [[development]] (new "Past publish failures": `EOTP` and `E404` per failed release run, read from the job logs). `verified_at` not moved.

## [2026-12-22] update | async-guard false positives and one-line statements

- Prose changed: [[limitations]] (`request`/`query` need evidence, `ASYNC_CALLBACK_HELL` exceptions, fixer skips shared lines), [[guards]]. `verified_at` not moved.
## [2026-12-22] update | config audit

- New page [[config-audit]], `index.md`. `.eslintignore` is no longer requested by `config-guard`.

## [2026-12-23] update | website

- New page [[website]], `index.md`.
## [2026-12-23] update | agent-v2

- [[agent-v2]], [[limitations]]: `engines.node` is derived from project files, seed scripts stay manual, fixes judged only by the re-audit say so.

## [2026-12-23] update | lock files

- New page [[lock-files]], `index.md`, [[limitations]] (OSV versions). `verified_at` of [[limitations]] not moved.

## [2026-12-23] update | secret detection

- New page [[secret-detection]], `index.md`.

## [2026-12-26] update | lock files per app

- [[lock-files]], [[limitations]]: `dependency-guard` reads the lock file of every nested app when the root has no `package.json`.

## [2026-12-26] update | config audit of split projects

- [[config-audit]], [[limitations]]: `config-guard` checks every nested app when the root has no `package.json`; PHP projects are not asked for a test script.

## [2026-12-26] update | tsconfig references

- [[config-audit]], [[limitations]]: `strict` of a solution file is judged by the configs it references.

## [2026-12-26] update | remote database passwords

- [[guards]], [[secret-detection]], [[limitations]]: the password of a database on a public host is `critical`; steps for a false positive in CI.

## [2026-12-26] update | hidden values

- [[secret-detection]], [[cli]]: assigned secret values are hidden completely; older baselines keep matching.

## [2026-12-26] update | packages not checked

- [[cli-routing]], [[cli]], [[limitations]]: the summary names the packages of a monorepo whose settings were not checked.

## [2026-12-26] update | env files of nested apps

- [[config-audit]], [[limitations]]: untracked, unignored `.env` files of a split project are found in every app folder.

## [2026-12-26] update | scan layer of split projects

- [[lock-files]], [[cli]], [[limitations]]: OSV and the compatibility rules run in every nested app when the root has no `package.json`.

## [2026-12-26] update | projects without package.json

- [[config-audit]]: one finding stands for every missing config file when no `package.json` exists.

## [2026-12-26] update | apps in the report

- [[cli-routing]], [[cli]]: the report names the apps of a project without a root `package.json`.

## [2026-12-26] update | strict default of TypeScript 6

- [[config-audit]], [[limitations]]: a missing `strict` is judged by the TypeScript version of the project.

## [2026-12-26] update | settings of referenced configs

- [[config-audit]], [[limitations]]: `noImplicitAny: false` behind a solution file without its own `compilerOptions` is a warning at the file that writes it.

## [2026-12-28] design | MCP server

- [[mcp-server]]: proposed design, not built. Added the `mcp-builder` skill under `.claude/skills/`.

## [2026-12-28] build | muraqib-mcp

- [[mcp-server]]: built in `mcp/` with context, audit and verify tools.

## [2026-12-31] update | calls with arguments on several lines

- [[guards]], [[limitations]]: `ASYNC_FLOATING_PROMISE` follows the chain from the closing parenthesis of the call.

## [2027-01-01] update | the not checked line names --workspaces

- [[cli-routing]], [[cli]], [[limitations]]: the line says `(use --workspaces)`, or why a package is still left out with the option.

## [2027-01-02] decision | stay on TypeScript 6

- [[stay-on-typescript-6]]: new page; the compiler is loaded through `src/shared/typescript-compiler.ts`.

## [2027-01-02] update | tsc that stops before type checking, tsconfig values of TypeScript 7

- [[limitations]], [[agent-v2]]: the two behaviours; the rest of both pages was not re-verified.
