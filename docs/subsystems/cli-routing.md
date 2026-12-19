---
title: CLI entry and command routing
type: subsystem
created: 2026-11-04
updated: 2026-12-19
sources:
  - code: src/cli/index.ts
  - code: src/cli/commands.ts
  - code: src/cli/args.ts
  - code: src/cli/audit-report.ts
  - code: src/cli/formatters.ts
  - code: src/orchestrator/not-analysed.ts
  - code: src/cli/module-status.ts
  - code: src/shared/ascii.ts
  - code: tests/unit/cli/lazy-ui.spec.ts
verified_at: 0c172ef
---

# CLI entry and command routing

`runCli` in `src/cli/index.ts` is a thin router. It picks one of four paths and does no
auditing itself. The bulk of the logic lives in sibling modules that were split out of the
old single file.

## Routing order

0. Before anything else `runCli` calls `installAsciiOutput(args)` (`src/shared/ascii.ts`). It wraps `process.stdout.write` and `process.stderr.write` so that emoji, check marks and box-drawing characters become ASCII (`[ok]`, `(critical)`, `+--+`) when `MURAQIB_ASCII=1`, or on Windows when the stream is piped. Letters of any language, Arabic included, are never changed, and `--json`, `--sarif` and `--format json|sarif` skip it entirely (`wantsMachineOutput`). `muraqib-agent` makes the same call in `src/agent-v2/cli.ts`.
1. `resolve`, `image`, `runtime` go to `runScanLayer` in `src/cli/commands.ts`.
2. `hook` is imported on demand from `src/hooks/cli.ts`, so git hooks start fast.
3. One of the legacy workflow flags hands off to the workflow runner `src/cli/audit-cli.ts`: `--url`, `--path`, `--upgrade`, `--safe`, `--presets`, `--schedule`, `--silent`, or one of the exact legacy `--skip-<module>` names (`LEGACY_SKIP_FLAGS`, `src/cli/index.ts:22`, for example `--skip-env`, `--skip-network`, `--skip-memory`). Matching is by exact name.
4. Everything else is parsed by `parseArgs` (`src/cli/args.ts`). A bare argument that is an existing directory or is written like a path (`./app`, `~/app`, `a/b`) and matches no flag is not used: it is kept in `ignoredPaths` and `runCli` prints `Ignoring '<path>'; use -p <path> to choose the project` on stderr (so JSON on stdout stays parseable). The project root is
   resolved, and `runCommand` dispatches `audit`, `agent`, `context`, `tool-schema` and the
   interactive mode.

## `--skip-modules` is not a legacy flag

`--skip-modules <list>` (`src/cli/args.ts:118`) belongs to the main CLI: it leaves the named modules out of `audit` (same matching as `--modules`) and is parsed by `parseArgs`. It never reaches the workflow runner, because step 3 compares exact names and `--skip-modules` is not in `LEGACY_SKIP_FLAGS`.

> ⚠️ Do not widen step 3 back to a `--skip-*` prefix test. It would send `--skip-modules` to the workflow runner, which does not know it, and the flag would be ignored.

## What the text report adds below the summary

`formatReport` (`src/cli/formatters.ts:75-91`) prints, only when they apply: `N issue(s) hidden by .muraqibignore`; a skipped-files line (files over 1 MB, a line over 2,000 characters, unreadable or not UTF-8; `src/utils/skipped-files.ts`); and the "not analysed" lines, for example `N .js file(s) not analysed by async-guard, dead-code-guard` (`src/orchestrator/not-analysed.ts`). The same data is in the JSON report as `ignored`, `skipped` and `notAnalysed`. These lines are information: they do not change the counts or the exit code, and a module marked `ok` next to such a line has not looked at those files.

## What the text report adds in the summary and the module list

- A `Modules: N ran, M skipped, K failed` line and a severity key (the points each severity takes off the `--report` score, from the same constants as the scorecard) come after the summary (`src/cli/module-status.ts`).
- Each module line starts with a fixed-width state word, `ran`, `skipped` or `failed`, and a detail in brackets (`no findings`, `3 findings: 1 critical, 2 info`, the reason it was skipped, or why a guard crashed). The state describes the run, not the findings: a guard result whose raw `status` is `error` ran, and only a `GUARD_ERROR` issue or a failed scanner means `failed`.
- Info findings of one kind (same code, else same title) are listed `INFO_SHOWN_PER_KIND` (3) times per module and the rest are counted in one line; `--all` (`options.all`, also the "every issue" follow-up in interactive mode) lists all of them. Other severities are never shortened, and the JSON, HTML, CSV and Markdown formats are not affected.

## Module map

| File | Owns |
|---|---|
| `src/cli/index.ts` | routing, entry block, public re-exports |
| `src/cli/args.ts` | flag table, `parseArgs`, `resolveProjectRoot` |
| `src/cli/commands.ts` | `runScanLayer`, `runCommand` and its runners |
| `src/cli/audit-report.ts` | `createAuditReport` |
| `src/cli/formatters.ts` | `formatReport` (text), including the hidden, skipped and not-analysed lines, the module state lines and the info grouping |
| `src/cli/module-status.ts` | `moduleRunStatus`, `countModuleStates`, `severityKeyLines` |
| `src/shared/ascii.ts` | `toAscii`, `shouldUseAscii`, `installAsciiOutput` |

Related: [[ci-commit-identity]] guards how changes to this subsystem reach `main`.

> ⚠️ The interactive UI must stay lazy. `tests/unit/cli/lazy-ui.spec.ts` reads the source of
> `src/cli/index.ts` and requires the literal `import("./interactive.js")` there, so the
> dynamic import cannot move into `src/cli/commands.ts`. It is passed to `runCommand` as a loader.

> ⚠️ Set `process.exitCode`, never call `process.exit()`. Exiting truncates large piped
> stdout at the 64KB pipe buffer (`src/cli/index.ts` entry block).

> ⚠️ `src/index.ts` does `export * from "./cli/index.js"`, so `formatReport`,
> `createAuditReport` and the option types must remain re-exported from `src/cli/index.ts`.
