---
title: Lock file reading
type: subsystem
created: 2026-12-23
updated: 2026-12-26
sources:
  - code: src/utils/installed-version.ts
  - code: src/scan/scanners/dependency/installed-packages.ts
  - code: src/core/helpers/pnpm-lock.ts
  - code: src/core/helpers/lockfile-duplicates.ts
  - code: src/core/dependency-guard.ts
  - code: src/scan/scanners/dependency/osv-engine.ts
  - code: src/scan/core/runner/package-targets.ts
  - code: src/scan/core/resolution/dependency-graph.ts
  - code: src/scan/core/resolution/resolution-applier.ts
  - code: tests/unit/utils/installed-version.spec.ts
verified_at: 5073412
---

# Lock file reading

Two readers answer different questions.

| Question | Code | Used by |
|---|---|---|
| Which packages are locked at more than one version? | `src/core/helpers/lockfile-duplicates.ts` | `dependency-guard` (see [[guards]]) |
| Which packages are locked at all? | `readLockedPackages`, `src/scan/scanners/dependency/installed-packages.ts` | OSV scan |
| What is locked for this direct dependency? | `readLockedVersions`, `src/utils/installed-version.ts` | OSV scan, `DependencyGraph`, `ResolutionApplier` |

The lookup reads `package-lock.json` and `npm-shrinkwrap.json` (lockfileVersion 1 to 3), `yarn.lock` (classic and berry) and `pnpm-lock.yaml` (5.x, 6.0, 9.0). It returns the real package name, so an `npm:` alias is checked as the package it installs. A workspace member uses the lock file of a parent folder, up to the repository root. The declared package manager's lock file is tried first.

`dependency-guard` reads the lock files next to the root `package.json`. When the root has none, it reads those of every nested app (`findApps`, `src/utils/find-apps.ts`: up to two folders deep, such as `backend` and `apps/web`) and reports each duplicate at its own file, such as `backend/package-lock.json`. Versions are compared within one app, never across apps. The root lock file is read once when an app has none of its own. A nested lock file that links outside the project is not read.

The scan layer does the same (`packageTargets`, `src/scan/core/runner/package-targets.ts`): OSV and the compatibility rules run in every nested app, and findings are located from the project root. A lock file shared by several apps reports an indirect package once. OSV leaves out an app that is a workspace of another app, because the lock file of that app covers it.

> ⚠️ pnpm 11 can write two YAML documents in one `pnpm-lock.yaml`; the first locks pnpm itself. A single-document `yaml.parse` throws on it, and counting its packages reports false duplicates. Read through `pnpmDocuments` (`src/core/helpers/pnpm-lock.ts`).

> ⚠️ The same pnpm reference has a different shape per version: `1.0.0_peer@2` and `/name/1.0.0` (v5), `/name@1.0.0` (v6), `name@1.0.0(peers)` (v9). v5 peer suffixes contain `@`, so test the slash form first.

> ⚠️ A plan's current version and the check in `ResolutionApplier` must come from the same order (`node_modules`, lock file, declared range). Otherwise `resolve` rejects every plan as stale when nothing is installed.

> ⚠️ `.gitignore` ignores `pnpm-lock.yaml` and `yarn.lock` everywhere except `tests/fixtures/locks/`. A lock file fixture elsewhere passes locally and is missing in CI.
