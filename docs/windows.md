---
title: Windows and other platforms
type: reference
created: 2026-12-20
updated: 2026-12-28
sources:
  - code: src/shared/paths.ts
  - code: src/shared/ascii.ts
  - code: src/shared/json-text.ts
  - code: src/shared/constants.ts
  - code: src/utils/package-manager-command.ts
  - code: src/utils/run-manager.ts
  - code: scripts/smoke-resolve.mjs
  - code: scripts/check-ascii-pipe.mjs
  - code: src/agent-v2/fix/command-check.ts
  - code: .github/workflows/ci.yml
  - code: .github/workflows/agent-v2-windows.yml
  - code: tests/unit/scan/resolution-applier-signals.spec.ts
  - code: src/agent-v2/ai-fix/cli.ts
verified_at: 7b56fc2
---

# Windows and other platforms

> Part of the [Muraqib documentation](../README.md). Short answer: **Windows is expected to work and CI now runs the full suite on it, and it was observed green on `windows-latest` (2026-12-22, PR 186 and the `main` run after it). No one has run it on a physical Windows machine or an interactive console yet.** Every Windows rule below was checked on Linux by passing `path.win32` or a fake `platform` to a pure function. That shows the logic, not that a Windows console behaves the same.

## Status

| Platform | Status |
|---|---|
| Linux | CI type-checks, builds and lints on Node 20.12, 22, 24 and 26, and runs the full suite on 20, 22, 24 and 26 (coverage on 20). |
| Windows | `cross-platform` job in `.github/workflows/ci.yml` (`windows-latest`, Node 22, 24 and 26, observed so far on 22 only: type-check, build, full `npm test`, audit smoke redirected to a file, audit through a pipe, a real `muraqib resolve`, `resolve --help`). **Observed green** on 2026-12-22 (type-check, build, full suite, audit smoke, `resolve --help`); that is a hosted CI runner, not an interactive console. Node 20.12.0 is left out there: npm does not install rolldown's Windows binding on it, so vitest cannot start (see `agent-v2-windows.yml`). The audit-through-a-pipe and real `resolve` steps were added on 2026-12-23 and **have not yet run on Windows or macOS**. Lint is not run on Windows. |
| macOS | Same job on `macos-15-intel` since 2026-12-22; the results below are from `macos-latest` (arm64), whose jobs were later cancelled for lack of runners (Node 22 only: on Node 20.12.0 npm does not install the rolldown binding there either, which the first real run showed). **Green on `main` in CI** (type-check, build, full suite, audit smoke); not run on a physical Mac, and the minimum Node 20.12.0 is not exercised on macOS. |

## Hazards found and what was done

| Hazard | Where | Result |
|---|---|---|
| `npm`, `npx`, `yarn`, `pnpm` are `.cmd` shims; `execFile("npm")` fails with ENOENT / EINVAL (the `muraqib resolve` failure) | `src/utils/package-manager-command.ts` | Handled by `managerCommand` (used by `resolve`, upgrade and the npm version probe). The launcher is looked up on `PATH` and run by its quoted full path. Unit-tested with a fake win32. |
| A bare `npm.cmd` makes `cmd.exe` search the current folder first, which during `resolve` is the audited project | same | **Fixed:** only absolute `PATH` folders (and Node's own) are searched; with no launcher the run fails with ENOENT. |
| A bare `git`, `docker` or `trivy` is looked up in the child's current folder first, which is the audited project | same | **Fixed:** started through `programPath` (full `.com` / `.exe` path from `PATH`). `tests/unit/utils/program-lookup.spec.ts` rejects a bare name in `src/` and checks the real lookup on the Windows CI job. |
| pnpm or bun installed as `.exe`, or bun installed by npm as `.cmd` | same | **Fixed:** the lookup takes `.com`, `.exe`, `.bat` or `.cmd`. |
| A shell with a separate argument list prints a deprecation warning on Node 24 (DEP0190) | `src/utils/run-manager.ts` | **Fixed:** the fixed arguments go into the command line. |
| `cmd.exe` cannot use a network (`\\server\share`) folder and runs in the Windows folder instead | same | **Fixed:** refused with a message; map the folder to a drive letter. |
| Ctrl+C restored the files while `taskkill` could still be starting | same | **Fixed:** `taskkill` is run by its full path and waited for. Not observed on Windows. |
| `resolve` failed on a `package.json` with a byte order mark, and rewrote CRLF endings to LF | `resolution-applier.ts`, `resolution-verifier.ts` | **Fixed**, with tests. |
| Killing a command tree, `SIGTERM` semantics, `node_modules` link needs a junction | `src/agent-v2/fix/command-check.ts`, `eval/run.ts` | Already handled (`taskkill /T /F`, `junction`). |
| Emoji and box characters become `?` or mojibake in a pipe or legacy code page | `src/shared/ascii.ts` | Already handled for `muraqib` and `muraqib-agent` (auto on win32 when not a terminal, `MURAQIB_ASCII=1/0` forces). `muraqib hook ...` and the `scan/cli.ts` entry install it too. **Fixed on 2026-12-23:** the symbols of the interactive prompts and `ℹ`, `·` stayed non-ASCII; a trailing emoji swallowed the line break; `-f json`, the `agent`, `context`, `tool-schema` commands, CSV and HTML could be altered by the conversion. |
| Paths with `\` in reports (`path.relative` results) | `image-guard`, `bundle-budget`, `docker-discovery`, `docker-engine` (IM-05), `muraqib hook` output | **Fixed:** they use `relativePosix` (`src/shared/paths.ts`), so the report is identical on every OS. Tested with `path.win32`. |
| Folder containment by string prefix (`startsWith(root + sep)`) ignores Windows case rules | `docker-discovery.ts` | **Fixed:** `isWithinRoot` (with `path.win32` it ignores case). |
| "Is this script the entry point?" by comparing `file://` URLs | `src/cli/index.ts`, `src/scan/cli.ts` | **Fixed:** `isMainModule` compares real paths (drive-letter case, `%20`, `/` vs `\`). Real installs use `bin/*.js`, so this only affected running `dist/cli/index.js` directly. |
| UTF-8 byte order mark in `package.json` (Notepad, PowerShell 5 `>`) made `JSON.parse` fail, so the file looked broken | 13 readers (config, compatibility, OSV, dependency graph, resolve, dead-code, fixer) | **Fixed:** `stripBom` before parsing. |
| ANSI colour codes in a redirected file or pipe | `src/shared/constants.ts` | **Fixed:** colour only for a terminal; `FORCE_COLOR` forces it, `NO_COLOR` disables it. This also applies on Linux: piped output is now plain. |
| CRLF in files the fixer edits (`package.json`, `.gitignore`, `.env.example`, `tsconfig`, sources) | `src/agent-v2/fix/**` | Already handled (line ending kept), tested by existing CRLF tests. `.gitattributes` keeps this repository itself on LF. |
| Shell hooks (`#!/bin/sh`) | `src/hooks/` | Work through Git for Windows' own `sh`. Tests that run a real shell or check mode bits are guarded with `describe.skipIf(process.platform === "win32")` (a documented platform guard, not a hidden failure). |
| Symlinks need Developer Mode or an elevated shell | tests only | Existing `canSymlink` probe skips the few tests that need a link when the machine cannot make one. |

## Not changed, and why

- **Interactive menu** (`@clack/prompts`, `chalk`): uses Unicode symbols on a terminal. Windows Terminal and current PowerShell show them; a legacy `cmd.exe` code page may not. Use `MURAQIB_ASCII=1` or `--no-interactive`. Not observed.
- **Files written with `--output`** are UTF-8 without a byte order mark and are never converted to ASCII; Windows PowerShell 5 may read them as ANSI. Use PowerShell 7 or `Get-Content -Encoding utf8`.
- **Git hooks written by `muraqib hook install`** are POSIX `sh` scripts and need Git for Windows.
- **`docker` / `trivy`** must be on `PATH`; `.exe` launchers work without a shell.

## Remaining unknowns

- The `cross-platform` job passed on a hosted runner only; interactive console behaviour (Ctrl+C, code pages, colours) is still unobserved.
- Lint on Windows and macOS has not been checked.
- Node 20.12.0 on Windows is not covered (npm optional-dependency bug).
- `muraqib resolve` with a real `npm.cmd` is exercised only by `scripts/smoke-resolve.mjs` in the `cross-platform` job (npm, a folder with a space, a local registry and OSV stand-in). It passes on Linux; **it has not yet run on Windows**. yarn, pnpm and bun are not run for real on any platform, and neither is the upgrade orchestrator on Windows.
- A redirected or piped `resolve` still contains the cursor-control escape codes of `@clack/prompts` (ASCII, but not plain text).
- `git`, `docker` and `trivy` are still started by bare name; on Windows a copy in the project folder could be found first.
- A shim installed by `npm i -g` (yarn, pnpm) looks for `node` in the current folder before `PATH` when no `node.exe` sits next to it.
- **Ctrl+C during `muraqib resolve`** was never observed on a real Windows console. On Linux, `tests/unit/scan/resolution-applier-signals.spec.ts` simulates `SIGINT` / `SIGTERM` with `process.emit` and checks that the files are restored. Both `describe` blocks in it (the hanging-package-manager one and the cancelled-during-verification one) are `describe.skipIf(process.platform === "win32")`, so nothing of this runs on the Windows CI job. How Windows delivers Ctrl+C to the child `npm.cmd` tree is untested.
- **Real Gemini calls from Windows** are not verified. The `ai-fix` tests use a fake generator factory (`tests/unit/agent-v2/ai-fix/propose.spec.ts`); no test or CI job calls the real API from any platform.
- **`--ai-fix` together with `--dry-run`** is tested on Linux only, with a fake generator (`tests/unit/agent-v2/ai-fix/cli.spec.ts`: prints the request, sends nothing, exits 0). Not run on Windows.
> ⚠️ A box-drawing character that carries shape, such as the `╱ ╲` brackets of the terminal logo, needs its own rule in `src/shared/ascii.ts` before the generic box rule, or it becomes `+`.

- **Output through a pipe**: the `cross-platform` job pipes the audit into `scripts/check-ascii-pipe.mjs` and reads `resolve` through pipes, both requiring pure ASCII on Windows. These steps have not yet run on Windows. A legacy console code page is not covered. Letters of other languages (the Arabic text of upgrade rules and of `muraqib-agent pr-description`) are never converted.
- **Docker and image checks** (`docker` / `trivy` discovery and execution) were never run on Windows. Tests are Linux-only (`tests/unit/scan/docker-discovery.spec.ts`); the `.exe` launcher behaviour in the notes above is expected, not observed.

> ⚠️ Start every external program through `programPath` or `managerCommand` (`src/utils/package-manager-command.ts`). A bare name lets Windows run a file from the audited project.
