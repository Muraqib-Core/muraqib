---
title: MCP server (design)
type: architecture
created: 2026-12-28
updated: 2026-12-28
sources:
  - code: src/agent/tool-definitions.ts
  - code: src/agent/run-audit-for-agent.ts
  - code: src/agent/types.ts
  - code: src/orchestrator/collect-results.ts
  - code: src/core/audit-context.ts
  - ext: https://ts.sdk.modelcontextprotocol.io/v2/llms.txt
verified_at: 93b9c8d
---

# MCP server (design)

**Status:** proposed, not built. Nothing under `src/mcp/` exists yet. It builds on the agent API described in [[ai]].
Implementation guide: `.claude/skills/mcp-builder/` (SDK v2).

## Goal

Let an AI assistant (Claude Code, Cursor, Claude Desktop) call Muraqib, read the findings, fix them and re-run. Finding `id`s are stable across runs, which makes that loop work.

## Scope

| Stage | In |
|---|---|
| v1 | `muraqib_audit`, `muraqib_context`: read-only, engine already exists |
| v1.1 | a `fix-muraqib-findings` prompt, one finding by `id`, baseline support |
| v2 | fix plan without applying it (from `muraqib-agent`), after its own security review |
| Out | editing files, remote HTTP, URL scanning, Gemini advice |

## Decisions

| Decision | Choice | Why |
|---|---|---|
| Transport | stdio only | the audit reads local files; HTTP would need authentication |
| SDK | `@modelcontextprotocol/server` v2 with Zod 4 | current stable; needs Node 20, the package needs 20.12 |
| Location | `muraqib mcp` inside `@muraqib/core` | one release, one version |
| Engine | `runAuditForAgent` unchanged | no second copy of detection |
| Writes | no tool writes or deletes | text in the audited project can steer the model |

The alternative location is a separate `@muraqib/mcp` package: lighter for people who do not use MCP, but a second release to keep in step.

> ⚠️ The new dependency needs the owner's approval first (root `CLAUDE.md`).

## Modules

Call path: client → `src/mcp/server.ts` → `tools/*` → `root.ts` → `src/agent` → orchestrator and guards → `format.ts`.

| File | Job |
|---|---|
| `src/mcp/server.ts` | `createServer(root)` and `serveStdio` |
| `src/mcp/tools/audit.ts` | input and output schemas, handler |
| `src/mcp/tools/context.ts` | wraps `getSystemContext()` |
| `src/mcp/root.ts` | resolve `path` and refuse anything outside the root |
| `src/mcp/format.ts` | paging, 25,000 character limit, text cleaning |
| `src/cli/` | the `mcp` command with `--project` |

`src/mcp` must not import `src/cli` or call `process.exit`: add `mcp` to `ENGINE_DIRS` in `tests/unit/architecture/no-cli-dependency.spec.ts`. The CLI loads it with `import()`.

## Tool contract

`muraqib_audit` takes a strict object (unknown arguments are rejected):

| Input | Default | Note |
|---|---|---|
| `path` | `.` | relative, inside the root |
| `modules` | all | |
| `failOn` | `error` | `critical`, `error`, `warning`, `info` |
| `osv` | `false` | sends package names and versions to OSV |
| `limit` | 25 | 1 to 100 |
| `offset` | 0 | |

- Output: the `AgentReport` fields plus `total`, `has_more`, `next_offset`, with an `outputSchema`. The text block is the same JSON.
- `summary` and `verdict` cover all findings, not only the page.
- Annotations: read-only, not destructive, idempotent, open-world (because of `osv`).
- `verdict: "fail"` is a successful call. Only `ok: false` is `isError: true`, with how to recover.
- Names match `AGENT_TOOL_DEFINITIONS`; a test keeps them in step.

`muraqib_context` takes nothing. Its `commands` and `guidance` must not mention options this server does not offer.

Left out on purpose, although `executeAgentTool` accepts them:

| Input | Risk |
|---|---|
| absolute `projectRoot` | the model audits any folder on the machine |
| `securityUrl` | the server requests any address the model picks |
| `aiAdvisory` | sends data to Gemini; the user's decision, not the model's |
| `docker` | runs the whole scan layer, OSV included, which the name hides |

> ⚠️ Do not expose `AGENT_TOOL_DEFINITIONS` and `executeAgentTool` directly over MCP: their schema accepts all four inputs above.

## Risks

> ⚠️ stdout carries the protocol. One `console.log` breaks the connection; log to stderr, and test that every stdout line is JSON-RPC.

> ⚠️ Confine paths with `realpath` and `isWithinRoot` (`src/shared/paths.ts`): `..`, absolute paths and symlinks.

> ⚠️ The audited project is hostile: never load or run its files. Review with the `hostile-input` skill.

> ⚠️ File names and messages in the report come from the project and may carry instructions for the model. Clean them (`src/utils/safe-output.ts`), cap long text, and say in the tool description that they are data.

> ⚠️ Everything returned reaches the model provider. Test with a fake secret that it appears in no field.

> ⚠️ This repository's own report was 79 findings, about 38,000 characters (measured 2026-12-28). Return fewer items; never cut the JSON.

> ⚠️ `runAuditForAgent` takes no `AbortSignal`, so cancelling does not stop the audit. It took about 2 seconds here; large projects are unmeasured.

> ⚠️ (unverified) `buildAuditContext` runs `git` by name with the project as working directory (`src/core/audit-context.ts:63`). Check on Windows that a `git.exe` inside the project is not picked up.

> ⚠️ `.muraqibignore` comes from the audited project and can hide findings; keep the `ignored` field in the output.

> ⚠️ Most examples online use SDK v1 (`@modelcontextprotocol/sdk`). Do not mix the two.

## Testing

1. Vitest: schemas, path refusal, paging, size limit, error mapping (85% coverage).
2. Integration: `@modelcontextprotocol/client` (dev dependency) starts the built server and calls both tools.
3. By hand: `npx @modelcontextprotocol/inspector node bin/muraqib.js mcp --project .`
4. Ten evaluation questions, as in the skill's `reference/evaluation.md`.
5. Before release: the `ship-check` skill.

## Phases (one PR each)

| # | Work | Done when |
|---|---|---|
| 0 | approve the dependency; try the Windows point | decision and result written down |
| 1 | `src/mcp` skeleton, `mcp` command, `muraqib_context` | visible in Inspector, stdout clean |
| 2 | `muraqib_audit` with path confinement and paging | tests 1 and 2 pass |
| 3 | hardening: secrets, injection, symlinks | every risk has a test or a written reason |
| 4 | evaluation, [[ai]], release | `ship-check` passes |

## Connecting a client (after release)

`claude mcp add muraqib -- npx -y -p @muraqib/core muraqib mcp --project .`

The package has two bins, so `-p` is needed. Native Windows may need `cmd /c npx`. During development run `node <repo>/bin/muraqib.js mcp`.
