---
title: Guards extend BaseGuard and are assembled by GuardFactory
type: decision
created: 2026-12-21
updated: 2026-12-21
sources:
  - code: src/core/base-guard.ts
  - code: src/core/guard-factory.ts
  - code: src/core/orchestrator.ts
verified_at: b665e43
---

# Guards extend BaseGuard and are assembled by GuardFactory

**Status:** accepted. Part of the [[guards]] documentation; the CLI route that reaches them is in [[cli-routing]].

## Decision

- Every check is a class that extends `BaseGuard` (`src/core/base-guard.ts`). A guard returns an `AuditResult` from `execute()`; `run()` times it and turns a thrown error into an `error` result, so one broken guard never stops the others.
- Built-in guards are created in one place, `GuardFactory.createAllGuards` (`src/core/guard-factory.ts`). A guard that needs a target (a path or a URL) is created only when its setting is present in `GuardConfig`.
- `AuditOrchestrator` (`src/core/orchestrator.ts`) owns a factory, runs the guards in parallel, applies `moduleFilter` / `skipModules` and sorts the findings.
- Code outside the package adds a guard with `OrchestratorConfig.customGuards` (an instance, or a function that receives the run's `AuditContext`), or with `GuardFactory.registerGuard`. Custom guards are appended after the built-in ones and go through the same filter, timing and error handling.

## Why

- One shape means the renderers, the baseline, SARIF output and the agent report need no special case per guard.
- A single list of built-in guards is the only place to read to know what an audit runs.
- The orchestrator creates its own factory, so before `customGuards` an outside developer could only build next to the tool, not inside it. Passing guards in keeps the factory private and the extension point small.

## Consequences

- No standalone audit functions: a new audit is a `BaseGuard` subclass (the project rule in `CLAUDE.md`).
- Registrations belong to one factory instance. There is no global registry, so two orchestrators in one process never see each other's guards.

> ⚠️ A custom guard is filtered by its **module name** (a case-insensitive substring match against `moduleFilter` and `skipModules`), the same as a built-in one. Pick a name that does not contain the name of a built-in module, or `--skip-modules` for that module will skip yours too.

> ⚠️ A provider function that throws while the guards are being created makes the whole audit fail (`success: false`, the message in `error`). Only a guard that throws while it runs is contained to its own module. Keep construction free of work that can fail.
