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


## [2026-12-19] update | sync of the ten pages that were behind

- Prose changed: [[cli-routing]] (ASCII output, ignored positional paths, module state lines, severity key, info grouping with `--all`), [[cli]] (pointer to the module lines), [[guards]] (`void` advice for a dropped call in a plain callback), [[agent-v2]] (`MURAQIB_ASCII`), [[README.ar]] (rewritten against the English README and the current flags: commands, `audit` options, ASCII mode, exit codes, agent settings, `--ai-fix` in the privacy section).
- Moved `verified_at` after reading the code diffs, body unchanged: [[ai]] (shared model list, already described), [[limitations]], [[install]] and [[development]] (version bump only), [[validation]] (the async advice text changed, not the counts).
