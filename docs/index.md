# Muraqib Core -- documentation

Unified developer environment guardian and auditor for security, performance and architecture issues in AI-generated code.

This directory is a wiki maintained by an LLM: linked markdown pages, nothing outside the
repository. The rules are in [`CLAUDE.md`](CLAUDE.md).

## Start here

1. [[install]] -- install the package
2. [[cli]] -- command line usage
3. [[cli-routing]] -- how a command reaches a guard
4. [[guards]] -- what each guard checks

---

## concepts

_None yet._

## architecture

- [[mcp-server]] -- MCP server in `mcp/`: decisions, how verify decides, traps

## subsystems

- [[cli-routing]] -- CLI entry, routing and module map
- [[lock-files]] -- what is read from npm, yarn and pnpm lock files, and by whom
- [[git-hooks]] -- where `muraqib hook install` writes hooks
- [[ci-commit-identity]] -- PR check that rejects Claude identity or attribution
- [[config-audit]] -- which config files are requested and which are only noted
- [[website]] -- the documentation site and what a release must update by hand
- [[secret-detection]] -- what counts as a hardcoded secret and what is ignored

## decisions

- [[guards-extend-baseguard]] -- every guard extends `BaseGuard`; the factory builds the built-ins, `customGuards` adds yours
- [[ai-is-opt-in-and-never-breaks-the-audit]] -- AI is opt-in, never changes the result, and never skips silently
- [[redact-then-gate-before-sending]] -- redact, then check the final payload, before anything goes to Gemini
- [[stay-on-typescript-6]] -- why TypeScript 7 waits, and the one module that loads the compiler

## reference

- [[cli]] -- CLI options and exit codes
- [[ai]] -- AI agent commands and API
- [[windows]] -- Windows hazards found and fixed, CI status
- [[agent-v2]] -- ranked plan, verified fixes, Gemini
- [[guards]] -- guard lists and BaseGuard API
- [[sql-injection]] -- the opt-in SQL injection data-flow analysis: sources, sinks, limits, benchmark
- [[webview]] -- documentation web view
- [[REFERENCE]] -- generated project reference
- [[limitations]] -- the full list of what Muraqib cannot see or needs
- [[README.ar]] -- Arabic overview

## operations

- [[install]] -- installation
- [[ci]] -- CI/CD workflows
- [[development]] -- local development and contributing
- [[testing]] -- running the suite, git and Windows pitfalls
- [[validation]] -- real-project runs, offline evidence and manual triage

## history

_None yet._

---

## Using this wiki

```
/docs-sync     right after a deploy or release -- reads only what changed since verified_at
/docs-lint     integrity check (orphans, broken links, broken sources, stale, unverified)
/docs-query    ask the docs. If it is not there, the answer says so
/docs-status   commits not yet reflected, stale pages, recent work
```

Every page carries `verified_at`, the commit it was checked against. Change code, run
`/docs-sync`.
