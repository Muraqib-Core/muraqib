---
title: AI features are opt-in and never break the audit
type: decision
created: 2026-12-21
updated: 2026-12-21
sources:
  - code: src/scan/core/runner/audit-runner.ts
  - code: src/ai/advisor.ts
  - code: src/ai/gemini-client.ts
verified_at: c826087
---

# AI features are opt-in and never break the audit

**Status:** accepted. What each flag sends is in [[limitations]]; the commands are in [[cli]] and [[ai]].

## Decision

- Nothing is sent to Gemini unless the user asks: `--ai-advisory`, `muraqib-agent --explain` or `--ai-fix`.
- The findings, severities and exit code come from deterministic checks only. The AI text is added to the report and never changes the result.
- An AI feature that cannot run must say so, once, on stderr, and the audit goes on:
  - no key: `AuditRunner` prints "AI advisory skipped: no API key found" when `--ai-advisory` was asked for and no key is set (`src/scan/core/runner/audit-runner.ts:313`);
  - the package `@google/genai` is missing: one message per process (`warnIfGenAIMissing`);
  - a request fails: `warnAdvisoryFailure` names the model and what to set, without the raw SDK message.

## Why

- The tool is used in CI, where an optional extra must not turn a green build red or hang it.
- A silent skip is worse than a failure: someone who passed `--ai-advisory` would believe there was no advice to give.

## Consequences

- `generateFindingsAdvisory` (`src/ai/advisor.ts`) returns `null` without a key, and does not print. That is deliberate: the one line is printed by its caller, the audit runner, which is where the user's flag is known. Printing in both places would show the same warning twice on every run. A program that calls the function directly is told by its documented `null`.

> ⚠️ Do not add a second "no key" warning inside `generateFindingsAdvisory`. The `--ai-advisory` path already prints one in `AuditRunner`, and the test "says so on stderr when AI is requested without any API key" (`tests/unit/scan/audit-runner.spec.ts`) expects it there.
