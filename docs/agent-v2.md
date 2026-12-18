---
title: Agent v2
type: reference
created: 2026-11-04
updated: 2026-12-18
sources:
  - code: src/agent-v2/cli.ts
  - code: src/agent-v2/fix/suppress.ts
  - code: src/agent-v2/fix/fixers/tsconfig-flag.ts
  - code: src/agent-v2/fix/fixers/engines-node.ts
verified_at: e5a7aa6
---

# 🛠️ Agent v2: ranked plan, verified fixes, optional Gemini

> Part of the [Muraqib documentation](../README.md). See also [ai.md](ai.md) and [cli.md](cli.md).

`muraqib-agent` is a separate command. **It detects nothing itself:** problems are found by the v1 audit (`muraqib`, read through `src/agent`, the read-only audit API for external AI agents) and `muraqib-agent` only plans, fixes (with verification), explains and writes the PR text. It turns the audit into an ordered plan and, for three problem types, into fixes that are proven by re-running the audit. Hardcoded secrets and undocumented environment variables are found by the v1 audit itself (`secret-guard`, `env-docs-guard`), which also reads `.muraqibignore`; the agent only plans and fixes them. See [`src/agent-v2/README.md`](../src/agent-v2/README.md) for details and [`EVALUATION.md`](../src/agent-v2/EVALUATION.md) for measured results.

```bash
muraqib-agent run                        # the whole loop: plan, verified fixes, ONE question, apply on a new branch, re-audit, report
muraqib-agent run --dry-run              # stop after the verified list; nothing is written to the project
muraqib-agent plan                       # ranked list of what to fix first; offline, no LLM
muraqib-agent plan --explain --lang ar   # + a short explanation per step (Gemini if a key is set)
muraqib-agent fix                        # verified fixes; patch goes to the OS temp dir (path printed), project untouched
muraqib-agent fix --apply                # applies on a new branch, asking before each fix; no commit
muraqib-agent pr-description             # PR text written from the real verification result
muraqib-agent eval                       # fixer accuracy on eight built-in projects with known problems
muraqib-agent plan --osv --docker        # also list dependency advisories and Docker findings (network)
```

### `muraqib-agent run`: the one-command loop

1. **Audit and plan** (`--module`, `--all`, `--osv`, `--docker` as in `plan`): counts by severity, fixable against manual, hidden info items.
2. **Verify** every fix on a temporary copy with the same gate as `fix` (and `--verify-cmd`): the verified fixes are listed one per line with a note when they change run-time behaviour (a secret read from `process.env`, a `.catch` that logs, an added `await`), and the rejected ones with the reason. A decision that needs a choice is asked in a terminal, or answered with `--choose`.
3. **One question:** `Apply N verified fix(es) on a new branch? [y/N]`. `--yes` skips it. With no terminal and no `--yes` it changes nothing and exits 2. `--dry-run` stops after step 2.
4. **Apply** with the same safety checks as `fix --apply` (git repository, clean working tree, a new branch `agent/fix-<time>`, never your current branch). It never commits, pushes or runs `git rm`.
5. **Re-audit the real project** and print before/after by severity, the fixes applied, any NEW issue (loudly, with the way back) and what is left for you with reasons (a tracked `.env`, secrets to rotate).

A Markdown report is written to a new file in the OS temp folder (path printed) or to `--report <file>`: summary, applied and rejected fixes, what is left, a before/after table, and the commands to review, keep and undo. `--pr-description` also prints the PR text. Exit codes: 0 completed (also when manual items remain or nothing was fixable), 1 error (audit failed, not a git repository, dirty tree, a verified fix failed when applied, a new issue appeared), 2 usage error (bad option, missing folder, or no terminal and no `--yes`). `plan`, `fix` and `muraqib audit` are unchanged.

`--osv` and `--docker` work on `plan`, `fix` and `pr-description`. They are off by default and switch on the v1 scan layer for the plan only; its issues are always `manual` and keep the scan layer's own advice. The re-audit that verifies a fix never uses them, so verification stays offline.

Client-side code stays manual: a secret in a file that ships to a browser or an app (React, Vue, Svelte or Angular files, `"use client"`, `frontend`/`client`/`web`/`public`/`mobile`/`ios`/`android` folders, `window`, `document`, `localStorage`, `import.meta.env`) is never moved to `process.env`, because an environment variable cannot protect it. `plan` says to move the call behind a server or API route and rotate the key.

Fixes: add a missing `await`; append a logging `.catch(...)` to a `.then()` chain that is a statement of its own (a returned, assigned, argument or ternary chain is left to you, and `plan` says why); move a hardcoded secret to `process.env.NAME` (and document `NAME=` in `.env.example`); create or complete `.env.example`; add `engines.node` to `package.json` (text edit: indentation, CRLF and key order kept); enable `noImplicitAny` in `tsconfig.json` only when the project's own `tsc --noEmit` shows no new errors (otherwise `left manual: enabling noImplicitAny adds N errors`; `strict` is never changed). A fix is kept only if its issue disappears and no new issue appears. Fixes that remove a secret are never written to the patch file (a diff would contain the secret); they are applied only with `--apply`. `--offer-ignore-secret` (on `fix` and `run`, off by default) offers a `muraqib-ignore-secret` comment for a finding the plan calls a likely false positive; each one needs its own `[y/N]` (`--yes` does not answer it), and it is counted apart as `N findings suppressed with muraqib-ignore-secret (not fixed)`. `fix` ends with a before/after Summary, and `plan` hides info items unless you pass `--all`, and you must rotate the exposed secret.

> ⚠️ A config issue's setting is read from its title (`package.json › engines.node`), never from its tags: the agent layer sorts the tags alphabetically, so "the last tag" is not the setting. The code differs by rule set too: package.json rules are `CONFIG_MISSING_CONFIG`, tsconfig rules `CONFIG_UNSAFE_SETTING` (`src/agent-v2/fix/fixers/engines-node.ts`).

> ⚠️ In propose mode the working tree is a temporary copy without `node_modules`, so a fixer that needs the project's compiler must look for it in the real project (`originalRoot`). The compiler check links the real `node_modules` into its own copy and runs `node node_modules/typescript/bin/tsc`, not `npx`, so Windows `.cmd` shims never matter (`src/agent-v2/fix/command-check.ts`, `countErrors`). Not run on Windows in CI: only the command is built portably.

> ⚠️ A suppression must never be counted as a fix. It lives in its own list on the session result (`suppressions`), not in `outcomes`, and `run --yes` must not answer its question: both rules keep a better score from being bought by hiding findings (`src/agent-v2/fix/suppress.ts`, `session.ts`).

## Optional: Gemini explanations (free key)

Gemini is optional and only used by `plan --explain`; without a key you get the same plan with built-in explanations. It never edits code.

1. **Get a key:** open [Google AI Studio](https://aistudio.google.com/apikey), sign in with a Google account, choose **Create API key**, and copy it. The free tier has usage limits set by Google (they change; check AI Studio). On the free tier Google may use submitted content to improve its products; Muraqib sends only redacted issue metadata (code, severity, file, line, a redacted description), never file contents.
2. **Install the optional package** in the project where you run Muraqib: `npm i @google/genai`.
3. **Put the key in an environment variable, never in a file:**
   ```bash
   # macOS / Linux: this terminal session only (`read -s` keeps it off the screen and out of shell history)
   printf "Gemini key: "; read -rs GEMINI_API_KEY; echo; export GEMINI_API_KEY
   # Windows PowerShell
   $env:GEMINI_API_KEY = "<your key>"
   ```
   `GOOGLE_API_KEY` also works. Muraqib reads only the process environment, not `.env` files. To keep the key across sessions, set it in your OS or shell profile, not in the repository.
4. **Run and check:** `muraqib-agent plan --explain --lang ar`. The last lines should read `Explanations: llm (gemini-flash-lite-latest, 1 request(s), ...)`. A second run reads `cached` and makes 0 requests. If it says `fallback`, the note below it tells you why (no key, package missing, rate limit reached, or a request error).

Limits: one batched request for the top 10 steps (`--explain-top`), at most 3 requests per run, up to 2 retries after HTTP 429 or 503 (temporary overload), results cached in `~/.cache/muraqib-agent`. The default model is the alias `gemini-flash-lite-latest`, because Google retires named models (a retired model answers HTTP 404 even while it is still listed). To try another one without editing code: `$env:MURAQIB_AGENT_MODEL = "gemini-3.5-flash"` (PowerShell) or `export MURAQIB_AGENT_MODEL=gemini-3.5-flash`. Never commit your key or paste it into issues or chats.

If it prints `fallback`, the `Note:` line under it gives the reason (no key, package missing, retired model, key rejected, temporary overload, network). The full table and the commands to check which models your key can use are in [`src/agent-v2/README.md`](../src/agent-v2/README.md#if-it-says-fallback). A real-key run has been checked once by hand; see [`EVALUATION.md`](../src/agent-v2/EVALUATION.md) for what is and is not measured.
