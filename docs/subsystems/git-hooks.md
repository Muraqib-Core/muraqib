---
title: Git hooks installation
type: subsystem
created: 2026-11-05
updated: 2026-12-22
sources:
  - code: src/hooks/install.ts
  - code: src/hooks/cli.ts
  - code: src/hooks/availability.ts
  - code: tests/unit/hooks/install.spec.ts
verified_at: 185e41e
---

# Git hooks installation

`muraqib hook install` and `uninstall` (`src/hooks/cli.ts`) write the pre-commit hook, and the opt-in pre-push hook with `--pre-push`, into the right hooks directory. `resolveHooksLocation` (`src/hooks/install.ts:57`) finds that directory from the repository the command runs in.

## Where hooks go

1. The repository root comes from `git rev-parse --show-toplevel` (`src/hooks/install.ts:58`).
2. If `core.hooksPath` is set, it is resolved against the root. Husky v9 (`.husky/_`) resolves to the editable `.husky` folder instead of the generated one (`src/hooks/install.ts:44`).
3. Otherwise the default is the `hooks` folder under the git common directory, so linked worktrees share the main repository's hooks (`src/hooks/install.ts:74`).

The result is `{ gitRoot, dir, kind }` with `kind` one of `git`, `hooksPath` or `husky`. Running outside a repository throws "Not a git repository".

Install edits an existing hook in place and only adds or updates Muraqib's marked block. A hook file that is not a shell script is skipped with a reason, and the command then exits 1 (`src/hooks/install.ts:102`, `src/hooks/cli.ts`). Uninstall also checks the default `.git/hooks` directory, so blocks left from before `core.hooksPath` was set are removed (`src/hooks/install.ts:150`).

The hook never blocks when it cannot find Muraqib, so install checks that up front: `canHookRunMuraqib` (`src/hooks/availability.ts`) repeats the block's lookup, and `hook install` warns when it fails.

> ⚠️ `npx`, `npm run`, pnpm dlx and bunx put `node_modules/.bin` folders on `PATH` that a later `git commit` does not have. `canHookRunMuraqib` must keep ignoring them, or an `npx` install looks fine while nothing is checked.

> ⚠️ git prints the repository root with forward slashes even on Windows, while `dir` is built with `path.resolve`. `resolveHooksLocation` passes the root through `path.resolve` so both fields use the platform's separator; without that, Windows callers see a mixed-separator result and equality checks fail (`src/hooks/install.ts:60`).

> ⚠️ Tests that expect "Not a git repository" only hold when no parent of the temp directory is a repository; see [[testing]] for the git ceiling that guarantees it.
