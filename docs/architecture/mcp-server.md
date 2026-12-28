---
title: MCP server (design)
type: architecture
created: 2026-12-28
updated: 2026-12-28
sources:
  - code: mcp/src/server.ts
  - code: mcp/src/project.ts
  - code: mcp/src/audit.ts
  - code: mcp/src/clean.ts
  - code: mcp/src/compare.ts
  - code: mcp/src/ignores.ts
  - code: mcp/src/session.ts
  - code: mcp/src/tools/audit.ts
  - code: mcp/src/tools/verify.ts
  - code: mcp/src/tools/context.ts
  - code: src/agent/run-audit-for-agent.ts
verified_at: b94a10d
---

# MCP server (design)

**Status:** built in `mcp/`, in a draft pull request; not merged, not published. It builds on the agent API in [[ai]].
How to run it and what each tool returns: `mcp/README.md`.

## Decisions

| Decision | Why |
|---|---|
| A separate package in `mcp/` that depends on the published `@muraqib/core` | the core is not touched while the server is on trial |
| Fold it into the core as `muraqib mcp` once it has proved itself | one release, one version |
| stdio only, SDK v2 (`@modelcontextprotocol/server`), Zod 4 | the audit reads local files |
| One project, read-only tools | text in the audited project can steer the model |
| `muraqib_verify` with a baseline kept in memory | telling the assistant what its edit really did is the value over running the CLI |
| The first audit of a target stays the baseline | a second audit must not reset away what was silenced |

## How verify decides

Findings are matched by module, code, file and message without line numbers (`mcp/src/compare.ts`). A finding that is gone is `hidden` when the unfiltered run still finds it or its file gained an ignore comment, then `unverified` or `fileRemoved` when it could not be looked at, and only otherwise `fixed`.

> ⚠️ `noIgnore` in the core covers `.muraqibignore` and `muraqib-ignore-secret` only. The `-security`, `-env`, `-react`, `-dead` and `unreachable` comments stay active, which is why `mcp/src/ignores.ts` looks for new ones itself. A new marker in the core needs a match there.

> ⚠️ With `CI` set, the core refuses `muraqib-ignore-secret` on a critical secret and appends a note to its message. `verify` drops that note before matching, or the same secret reads as new. Tests set `CI` themselves so they behave the same everywhere.

> ⚠️ `memory-guard` measures the auditing process, not the project. In a long-lived server its findings come and go between runs, so `verify` showed them as new or hidden. `runAudit` drops it and recomputes the counts and the verdict.

> ⚠️ A module name that matches nothing makes the core return a passing report with no modules. `runAudit` refuses it, or a typo reads as a clean project.

> ⚠️ `mcp/src/index.ts` sets `NoDefaultCurrentDirectoryInExePath` before anything runs: on Windows the published core starts `git` in the audited folder, where a planted `git.exe` would win. Keep it even after the core starts programs by full path.

> ⚠️ The report ids of the agent API include the line number. Do not match findings by `id` across edits.

> ⚠️ The identity and the analysability limits are copies of `fingerprintIssue` (`src/orchestrator/baseline.ts`) and the file scanner. Replace them with the core's when the package is folded in.

> ⚠️ The published core lags the repository (1.9.1 has no `uncheckedPackages`). Code in `mcp/` can use only what is released.

> ⚠️ A module that fails must stay an error (`mcp/src/audit.ts`), or its findings would read as fixed.

> ⚠️ Do not expose the core's `AGENT_TOOL_DEFINITIONS` over MCP: it accepts any `projectRoot`, a `securityUrl` and AI advice.

> ⚠️ stdout carries the protocol. Log to stderr only.

> ⚠️ Everything returned reaches the model provider. Text from the project is cleaned and cut (`mcp/src/clean.ts`), and ignore comments are reported without their line text, which may hold a secret.

## Open

- (unverified) The core runs `git` by name with the project as working directory (`src/core/audit-context.ts:63`). Try on Windows that a `git.exe` inside the project is not picked up, before publishing.
- Cancelling a call does not stop the audit.
- Later: one finding by id, a prompt, an `outputSchema`, a fix plan, an MCPB bundle.
