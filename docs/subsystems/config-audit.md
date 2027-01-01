---
title: Config audit file checks
type: subsystem
created: 2026-12-22
updated: 2026-12-26
sources:
  - code: src/core/config-audit.ts
  - code: src/core/config-settings.ts
  - code: src/core/config-env-files.ts
  - code: src/core/helpers/typescript-version.ts
  - code: src/core/helpers/git-protection.ts
  - code: src/core/helpers/tsconfig-parser.ts
  - code: src/core/helpers/workspace-tsconfigs.ts
  - code: tests/unit/core/config-guard.spec.ts
  - code: tests/unit/core/config-guard-apps.spec.ts
  - code: tests/unit/core/config-guard-references.spec.ts
  - code: tests/unit/core/config-guard-nested-env.spec.ts
  - code: tests/unit/orchestrator/workspaces-config.spec.ts
verified_at: 6f26e9b
---

# Config audit file checks

`performConfigAuditInternal` (`src/core/config-audit.ts`) backs `config-guard` (see [[guards]]). It works with two file lists:

- **Critical** (`criticalConfigs`): reported as `CONFIG_MISSING_CONFIG` when absent, with a severity per file. A missing `tsconfig.json` is only informational without TypeScript signals.
- **No `package.json` at all**, neither in the root nor up to two folders below it: one error, `No package.json found` (`reportNoPackageJson`), stands for every missing file. It says where Muraqib looked, not that the project is not a Node.js project, because the app may be deeper. Files that exist are still checked.
- **Optional** (`optionalConfigs`): listed as found when present, never requested.

## Solution files

A `tsconfig.json` with `references`, an empty `files` and no `include` compiles nothing itself (Vite creates it this way). `looseReferences` (`src/core/helpers/tsconfig-parser.ts`) reads the configs it points to, and `strict` is reported only when one of them does not turn it on; the suggestion names that config. A referenced config that is missing, broken or linked outside the project does not count as strict. An empty `references` list proves nothing, so the warning stays. A `tsconfig.json` that compiles files of its own is judged by its own options, with or without `references`.

When the `tsconfig.json` has no `compilerOptions` of its own, `noImplicitAny: false` in a referenced config is reported at the file that writes it, which may be a base that several configs extend (`referencesTurningOff`). It is a `warning`, not the `error` it is in `tsconfig.json`: these files were not checked before, and a project that passed keeps passing.

In a split project, a referenced app that has its own `strict` finding is not reported again at the root.

> ⚠️ Keep the message and the location of the `strict` finding: they are part of its baseline fingerprint. Only the suggestion changes for a solution file.

## The default of `strict`

TypeScript 6 turned `strict` on by default, so a `tsconfig.json` that does not write it is judged by the TypeScript version of its folder (`strictByDefault`, `src/core/helpers/typescript-version.ts`). The version is the installed one when it fits the nearest `package.json`, else the one in the lock file, else the lowest one the range allows. Below 6, or when nothing tells the version, a missing `strict` is still reported. `strict: false` always is.

In a split project the root `tsconfig.json` belongs to no `package.json`; it is strict by default only when every app that names TypeScript uses 6 or later.

## Split projects

When the root has no `package.json` but nested folders do (`findApps`, `src/utils/find-apps.ts`: `backend`, `apps/web`), `auditSplitProject` checks every app and reports findings at paths such as `frontend/tsconfig.json`. Something missing can be covered by the root; something wrong is reported where it is written.

| Check | In a nested app |
|---|---|
| `.gitignore` | Covered by the app's own, one in a folder above it, or the root one; otherwise reported once, at the root |
| `tsconfig.json` | Covered by the root one; otherwise an error, for TypeScript apps only |
| `strict`, `noImplicitAny` | Checked per app; a setting that is only inherited from the root `tsconfig.json` is reported at the root alone |
| `description`, `license` | Not asked for when the app is `private` |
| `engines.node`, `scripts.test` | Reported once per app; the suggested Node.js range falls back to root files such as `.nvmrc` |

A nested `tsconfig.json` that links outside the project is not read. A `.env` that git neither tracks nor ignores is looked for in the root and in every app folder; tracked ones are found anywhere, and each file is reported once. `muraqib-agent` edits root files only, so findings of nested apps stay manual.

With a root `package.json`, only the root is checked, unless `--workspaces` adds the nested packages (below). A `composer.json` beside a `package.json`, at the root or in an app, marks a PHP project, which is not asked for a `test` script.

## Nested packages (`--workspaces`)

With a root `package.json` and the option, `auditNestedPackages` runs after the root checks. The root findings never change, because they are in the baselines of runs without the option. A cause that the root already reports, or that several packages share, is not repeated.

| Check | In a nested package |
|---|---|
| Invalid `package.json` or `tsconfig.json` | Reported in each |
| `.gitignore`, `engines.node`, `scripts.test` | Not reported: the root finding covers the project |
| `tsconfig.json` missing | Covered by one in a folder above; otherwise one finding for the project, for packages with TypeScript code |
| `strict`, `noImplicitAny` | Reported once, at the file that writes the setting. A `strict` nobody writes is reported at the base the packages share, or at the package |
| `description`, `license` | Only when the package is not `private`, as `info` |
| `.env` files | As in a split project; each file once, also when a workspace links to its folder |

`WorkspaceTsconfigs` (`src/core/helpers/workspace-tsconfigs.ts`) follows `extends` by path and by the name of a package in the project (`@repo/typescript-config/base.json`, found by the `name` in its `package.json`, never through `node_modules`). It reads no file outside the project. When a base cannot be read, its name matches no package, or two packages have that name, a missing `strict` is not reported; a `strict: false` in a file that can be read still is.

`dependency-guard` reads the lock file of a package only when the package has its own. A link to another lock file does not count.

> ⚠️ Keep `.eslintignore` optional. ESLint works without it and ESLint 9+ does not read it under flat config, so requesting it was a false alarm on real projects, including monorepos with no ESLint config at the root.
