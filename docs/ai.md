---
title: AI agents
type: reference
created: 2026-11-04
updated: 2026-12-18
sources:
  - code: src/agent/index.ts
  - code: src/agent-v2/ai-fix/propose.ts
verified_at: e1c45e0
---

# 🤖 AI agents (Claude Code, Cursor, MCP clients)

> Part of the [Muraqib documentation](../README.md). See also [agent-v2.md](agent-v2.md) and [cli.md](cli.md).

Muraqib is usable as a tool by LLM agents. The agent output is a versioned (`schemaVersion: "1.0"`), deterministic JSON report: no timestamps or durations, issues sorted by severity, and stable issue `id`s so an agent can confirm a fix by re-running.

```bash
muraqib agent -p ./my-app --osv --max-issues 50   # AgentReport as JSON; exit 1 on blocking findings, 3 on scanner failure
muraqib context                                    # capabilities, modules, severity semantics
muraqib tool-schema                                # tool definitions (MCP / tool-use compatible)
muraqib audit --json                               # classic report as JSON (shorthand for --format json)
```

Programmatic use:

```typescript
import { runAuditForAgent, getSystemContext, AGENT_TOOL_DEFINITIONS, executeAgentTool } from "@muraqib/core";

const report = await runAuditForAgent({ projectRoot: process.cwd(), osv: true, maxIssues: 50 });
// { ok, verdict: "pass" | "fail", summary, modules, issues[], truncated }

await executeAgentTool("muraqib_audit", { projectRoot: "/app" }); // tool-call dispatcher
```

`runAuditForAgent` never throws or prints: if the audit cannot run it returns `{ ok: false, error }`. The engine has no dependency on the CLI renderers, so a VS Code extension can call the same API.

## Gemini inside `muraqib-agent`

This page is about LLM agents calling Muraqib. `muraqib-agent` can also call Gemini itself, only when you pass a flag: `--explain` sends redacted finding metadata and no code, `--ai-advisory` sends redacted findings and dependency names, and `fix --ai-fix` sends the lines of code at a few compiler errors and may propose edits to them (verified on a copy and confirmed by you before they are applied). What each flag sends is listed in [limitations.md](limitations.md#what-is-sent-to-gemini), and `--ai-fix` is described in [agent-v2.md](agent-v2.md).

