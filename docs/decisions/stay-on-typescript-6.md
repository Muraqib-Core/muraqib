---
title: Stay on TypeScript 6 and reach the compiler through one adapter
type: decision
created: 2027-01-02
updated: 2027-01-02
sources:
  - code: src/shared/typescript-compiler.ts
  - code: extension/scripts/bundle.mjs
  - code: tests/unit/shared/typescript-compiler.spec.ts
  - ext:  https://www.npmjs.com/package/typescript/v/7.1.2
verified_at: 841df17
---

# Stay on TypeScript 6 and reach the compiler through one adapter

**Status:** accepted. The compiler is used by [[sql-injection]], by the import-cycle check described in [[limitations]] and by [[agent-v2]].

## Decision

- Muraqib keeps depending on `typescript` 6. It is not upgraded to 7 for now.
- Code under `src/` takes the compiler and its types from `src/shared/typescript-compiler.ts` only. `tests/unit/shared/typescript-compiler.spec.ts` fails when another file names the package.
- Auditing a project that itself uses TypeScript 7 is supported: Muraqib parses with its own compiler, and `muraqib-agent` runs the project's `tsc`.

## Why

- In 7.1.2 `require("typescript")` returns only `version` and `versionMajorMinor`. The API is under `typescript/sync`, `typescript/async` and `typescript/ast`, so moving is a rewrite of every use, not a version bump.
- That API drives the native compiler, shipped as one package per platform. The VS Code extension bundles the compiler into a single JavaScript file (`extension/scripts/bundle.mjs`), which cannot carry it the same way.
- The linter's `@typescript-eslint` packages accept TypeScript below 6.1.
- Nothing Muraqib does today needs the 7 API.

## What would trigger the migration

Any one of these:

- Muraqib must parse syntax that TypeScript 6 cannot.
- TypeScript 6 stops getting security or important fixes, or a Node version Muraqib supports cannot run it.
- `@typescript-eslint` supports TypeScript 7, and the 7 API has a documented stability promise.

The extension needs an answer before the move: ship the native binaries per platform, or use the `typescript/wasm` export (not tried, unverified).

> ⚠️ A newer TypeScript accepts tsconfig options and values that Muraqib's does not. Reading a project's tsconfig must ignore those errors, not give up on the file: dropping `verbatimModuleSyntax` hides import cycles that exist at run time (`src/core/helpers/type-only-cycles.ts`).

> ⚠️ `tsc` prints no type errors when it stops at a syntax error or at a removed tsconfig option, so an error count is only comparable when both runs checked types (`typeCheckBlocker` in `src/agent-v2/fix/command-check.ts`).

> ⚠️ The adapter loads Muraqib's own compiler, never the audited project's: loading the project's would run its code during an audit.
