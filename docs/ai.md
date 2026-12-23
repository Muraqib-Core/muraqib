---
title: AI agents
type: reference
created: 2026-11-04
updated: 2026-12-23
sources:
  - code: src/agent/index.ts
  - code: src/agent-v2/ai-fix/propose.ts
verified_at: 185e41e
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

This page is about LLM agents calling Muraqib. Muraqib can also call Gemini itself, only when you pass a flag: `muraqib-agent plan --explain` sends redacted finding metadata and no code, `muraqib audit --ai-advisory` (or `muraqib agent --ai-advisory`) sends redacted findings and dependency names, and `muraqib-agent fix --ai-fix` sends the lines of code at a few compiler errors and may propose edits to them (verified on a copy and confirmed by you before they are applied). What each flag sends is listed in [limitations.md](limitations.md#what-is-sent-to-gemini), and `--ai-fix` is described in [agent-v2.md](agent-v2.md).

### When there is no advice

An AI flag never does nothing without saying so. The reason is one line on stderr, so JSON and SARIF on stdout stay clean, and the exit code is the same as without the line.

| Situation | What you are told |
| --- | --- |
| No API key, or `@google/genai` is not installed | That the AI step was skipped, and why |
| `--ai-advisory`, and the scan layer found no security finding | That there was nothing to advise on. The advisory only uses the security findings of the scan layer (`.env` and Docker checks), not the other modules' findings or dependency vulnerabilities. If Gemini reviewed unknown env variables first, the line says it flagged none |
| The request failed, or Gemini answered with no text or in an unexpected format | The failure, with the model when known |
| `--ai-advisory` with `--format sarif` or `csv` | That advice was received but the format cannot hold it. `text`, `json`, `md` and `html` show it |
| `--ai-advisory` on a command without an AI step (`context`, `tool-schema`, `hook`, the workflow runner) | That the flag was ignored (`resolve`, `image` and `runtime` given first reject it as an unknown argument) |
| `muraqib-agent plan --json --explain` with built-in explanations only | Why (the text report prints the same as `Note:`) |
| `--lang` or `--explain-top` without `--explain` | That they have no effect |
| `--ai-fix` with no rejected `noImplicitAny` change, or a run that stops before the AI step | That nothing was sent |

The advice is written by a model and is not verified by Muraqib.

### Which model is used, and `muraqib ai doctor`

The model names built into Muraqib (`src/ai/model-config.ts`) are guesses that Google can retire; they are not checked against the live service. Every AI path (`--ai-advisory`, `muraqib-agent --explain`, `--ai-fix`) goes through one function, `withModelFallback`, which works like this:

1. If you set `MURAQIB_AI_MODEL` (or the older `MURAQIB_AGENT_MODEL`), that model is the **only** one asked. Nothing is guessed or discovered, and a 404 is reported.
2. Otherwise a model found earlier is tried first (cache, below), then the built-in names in order.
3. If every built-in name answers HTTP 404, Muraqib reads the model list of **your** key (`models.list`), keeps the models that support `generateContent`, ranks them (names with `flash` first, `-latest` aliases before dated ones, preview/experimental last), tries the best three and remembers the choice.
4. If that finds nothing, the warning names the models that answered 404 and points to `muraqib ai doctor`.

The remembered choice is a small file `ai-model.json` in `$MURAQIB_AI_CACHE_DIR`, else `$XDG_CACHE_HOME/muraqib`, else `~/.cache/muraqib`. It holds model names and a timestamp, expires after 24 hours and is dropped as soon as the cached model answers 404. It never contains the key.

```bash
muraqib ai doctor
```

prints one `PASS` / `FAIL` / `SKIP` line per step: key present (the variable name, never the value), `@google/genai` installed, the service reachable, the usable models of your key, and one tiny `generateContent` call. A failing line says what to set (`GEMINI_API_KEY`, `MURAQIB_AI_MODEL`) or install (`npm install @google/genai`). Exit code `0`: every check passed; `1`: a check failed; `2`: usage error.

**What is verified and what is not.** The behaviour is covered by tests that use a mocked client and a local fake HTTP server; **no run with a real Gemini key has been made for this feature**, so the ranking has not been observed against Google's real model list. The opt-in workflow `.github/workflows/ai-smoke.yml` runs `muraqib ai doctor` nightly when the repository secret `GEMINI_API_KEY` exists, to catch a dead default early.


