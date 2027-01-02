---
title: CLI entry and command routing
type: subsystem
created: 2026-11-04
updated: 2026-12-26
sources:
  - code: src/cli/index.ts
  - code: src/cli/commands.ts
  - code: src/cli/args.ts
  - code: src/cli/audit-cli.ts
  - code: src/cli/workflow.ts
  - code: src/cli/audit-report.ts
  - code: src/cli/formatters.ts
  - code: src/cli/html-report.ts
  - code: src/cli/terminal-brand.ts
  - code: src/shared/brand.ts
  - code: src/cli/text-report.ts
  - code: src/orchestrator/not-analysed.ts
  - code: tests/unit/cli/lazy-ui.spec.ts
verified_at: 7b56fc2
---

# CLI entry and command routing

`runCli` in `src/cli/index.ts:48` is a thin router. It picks a path and does no
auditing itself. The bulk of the logic lives in sibling modules that were split out of the
old single file.

## Routing order

0. `runCli` first calls `installAsciiOutput` (`src/shared/ascii.ts`, the ASCII fallback for emoji and box characters, see `MURAQIB_ASCII` in [[cli]]) and then splits `--flag=value` into `--flag value` (`expandInlineValues`).
1. `resolve`, `image`, `runtime` go to `runScanLayer` in `src/cli/commands.ts`.
2. `hook` is imported on demand from `src/hooks/cli.ts`, so git hooks start fast (`src/cli/index.ts:57`). `ai` (`ai doctor`) is routed the same way to `src/ai/doctor.js` (`src/cli/index.ts:60`).
3. `assertKnownArguments` (`src/cli/args.ts`) rejects the first unknown option or command with a `UsageError`, which `runCli` prints on stderr and turns into exit `2` (`EXIT_USAGE`, `src/shared/usage-error.ts`). It runs before the workflow routing so that `--silent --typo` is caught too. `-h`/`--help` and a printing `--version` end the check, empty arguments are skipped, and a positional directory is left to the `Ignoring` warning. The scan layer raises the same error for its own unknown options (`parseScanArgs`, `src/scan/cli.ts`). `hook` and `ai` are routed earlier and keep their own parsers.
4. One of the legacy workflow flags (and no `resolve`/`image`/`runtime` word) hands off to the workflow runner `src/cli/audit-cli.ts`: `--url`, `--path`, `--upgrade`, `--safe`, `--presets`, `--schedule`, `--silent`, or one of the exact legacy `--skip-<module>` names (`LEGACY_SKIP_FLAGS`, `src/cli/index.ts:24`, for example `--skip-env`, `--skip-network`, `--skip-memory`). Matching is by exact name. `--fail-on` next to these flags is a `UsageError`, because the workflow runner has no severity levels; so are `--no-ignore` and `--workspaces`, which it does not read (`assertNoAuditOnlyFlags`, `src/cli/index.ts`).
5. Everything else is parsed by `parseArgs` (`src/cli/args.ts`). `assertBaselineSupported` rejects `--baseline`, `--update-baseline` and `--prune` on any command but `audit` (`src/cli/args.ts:215`). The project root is
   resolved (not for `context` and `tool-schema`), and `runCommand` (`src/cli/commands.ts:196`) dispatches `context`, `tool-schema`, `agent`, `resolve` (`-p <dir> resolve`, run in that directory) and `audit`. `audit` is the default and also loads the guided UI through the lazy loader when the run should be interactive.

## What the workflow runner takes from the project and the network

The network latency, security-header and HTTP optimizer stages of the workflow runner (`src/cli/workflow.ts`) probe only a URL the user gave: `--url` serves all three, `--security-url` alone serves only the security stage. Without one they print `Skipped` and count as skipped, not passed. `runAuditWorkflow` and `runAudit` behave the same for library callers.

The runner reads the `.env` files of the `--path` folder (or the working directory) as data for the env and cache stages (`src/cli/audit-cli.ts`, `AuditOptions.env`); real environment variables win.

> ⚠️ The audited project is untrusted. Keep `preserveProcessEnv: true` in `src/cli/audit-cli.ts`: writing the project's `.env` into `process.env` lets it set `NODE_OPTIONS`, `PATH`, proxies or `NODE_TLS_REJECT_UNAUTHORIZED` for Muraqib and the commands it starts. A new stage that needs project variables must take them from `options.env`.

## `--skip-modules` is not a legacy flag

`--skip-modules <list>` (`src/cli/args.ts:177`) belongs to the main CLI: it leaves the named modules out of `audit` (same matching as `--modules`) and is parsed by `parseArgs`. It never reaches the workflow runner, because step 4 compares exact names and `--skip-modules` is not in `LEGACY_SKIP_FLAGS`.

> ⚠️ Do not widen step 3 back to a `--skip-*` prefix test. It would send `--skip-modules` to the workflow runner, which does not know it, and the flag would be ignored.

## What the text report adds below the summary

`formatReport` (`src/cli/formatters.ts`) prints, only when they apply: `N issue(s) hidden by .muraqibignore` (`src/cli/formatters.ts:72`); a baseline line when `--baseline` is used; a count of merged duplicate findings; a `Modules: N ran, M skipped, K failed` line; a skipped-files line (files over 1 MB, a line over 2,000 characters, unreadable, not UTF-8, or a symlink leading outside the project; `src/utils/skipped-files.ts`); and the "not analysed" lines, for example `N .js file(s) not analysed by async-guard, dead-code-guard` (`src/orchestrator/not-analysed.ts`). A monorepo also gets `ℹ️ 2 packages not checked by compatibility-guard, config-guard (use --workspaces): apps/web, packages/api` (`formatUncheckedPackages`, `src/orchestrator/project-packages.ts`): with a `package.json` at the root, those guards read the root one only. With `--workspaces` they check the same list (`findCheckablePackages`) and the line disappears, except for a package whose `package.json` is a link out of the project or a broken link: it is never read, so it stays listed and the line gives that reason instead of the hint. Only the text report prints the line. Listed are folders with a `package.json` up to two levels deep and the declared workspaces. A project without a root `package.json` has `📦 Apps found: backend, frontend` under the project root instead (also in the HTML report). The same data is in the JSON report as `ignored`, `skipped`, `notAnalysed`, `uncheckedPackages` and `apps`. These lines are information: they do not change the counts or the exit code, and a module marked `ok` next to such a line has not looked at those files.

## How the findings are laid out

With `--all` the report also prints one line per module (`ran`, `skipped` or `failed`, `src/cli/module-status.ts`); by default only skipped and failed modules are listed. A severity key is printed in the footer with `--all` only.

The findings part of the text report lives in `src/cli/text-report.ts` (`collectFindings` merges, `groupByRule` ranks, `renderFindings` applies the line budget); `formatText` in `src/cli/formatters.ts` only builds the header and footer around it. The HTML report is in `src/cli/html-report.ts`; the logo and severity bar of the interactive terminal are in `src/cli/terminal-brand.ts`, with the colours and the terminal mark in `src/shared/brand.ts`. `--all`, `--max-lines` and `--quiet` are parsed in `src/cli/args.ts` and passed through `runAuditCommand`; see [[cli]] for what the report shows.

> ⚠️ The footer (scanner coverage, the `--all` hint, `End of Report`) is outside the 60-line budget, and the blank line before it is inside. A new line added above the footer must go through `renderFindings`' budget or the golden test `tests/unit/examples/demo-app.spec.ts` fails.

## Module map

| File | Owns |
|---|---|
| `src/cli/index.ts` | routing, entry block, public re-exports |
| `src/cli/args.ts` | flag table, `parseArgs`, `resolveProjectRoot`, `assertKnownArguments`, `expandInlineValues` |
| `src/cli/commands.ts` | `runScanLayer`, `runCommand` and its runners |
| `src/cli/audit-report.ts` | `createAuditReport` |
| `src/cli/formatters.ts` | `formatReport` (text, and the dispatch to the other formats), including the hidden, skipped and not-analysed lines, module states, severity key and info grouping |
| `src/cli/sarif.ts` | `formatSarif`, the `--format sarif` output ([[sql-injection]] shows a command that uses it) |
| `src/cli/text-report.ts` | Fix first, grouping by rule, merging of repeated causes, the line budget |

Related: [[ci-commit-identity]] guards how changes to this subsystem reach `main`.

> ⚠️ The interactive UI must stay lazy. `tests/unit/cli/lazy-ui.spec.ts` reads the source of
> `src/cli/index.ts` and requires the literal `import("./interactive.js")` there, so the
> dynamic import cannot move into `src/cli/commands.ts`. It is passed to `runCommand` as a loader.

> ⚠️ Set `process.exitCode`, never call `process.exit()`. Exiting truncates large piped
> stdout at the 64KB pipe buffer (`src/cli/index.ts` entry block).

> ⚠️ `src/index.ts` does `export * from "./cli/index.js"`, so `formatReport`,
> `createAuditReport` and the option types must remain re-exported from `src/cli/index.ts`.
