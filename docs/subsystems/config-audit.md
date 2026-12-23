---
title: Config audit file checks
type: subsystem
created: 2026-12-22
updated: 2026-12-22
sources:
  - code: src/core/config-audit.ts
  - code: tests/unit/core/config-guard.spec.ts
verified_at: 6f26e9b
---

# Config audit file checks

`performConfigAuditInternal` (`src/core/config-audit.ts`) backs `config-guard` (see [[guards]]). It works with two file lists:

- **Critical** (`criticalConfigs`): reported as `CONFIG_MISSING_CONFIG` when absent, with a severity per file. A missing `tsconfig.json` is only informational without TypeScript signals.
- **Optional** (`optionalConfigs`): listed as found when present, never requested.

> ⚠️ Keep `.eslintignore` optional. ESLint works without it and ESLint 9+ does not read it under flat config, so requesting it was a false alarm on real projects, including monorepos with no ESLint config at the root.
