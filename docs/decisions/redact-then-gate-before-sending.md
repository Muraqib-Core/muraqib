---
title: Redact, then gate, before anything is sent to Gemini
type: decision
created: 2026-12-21
updated: 2026-12-21
sources:
  - code: src/ai/advisor.ts
  - code: src/ai/safe-metadata.ts
  - code: src/ai/gemini-client.ts
verified_at: b665e43
---

# Redact, then gate, before anything is sent to Gemini

**Status:** accepted. The full list of what each flag sends is in [[limitations]]; this page records why it is built that way. See also [[ai-is-opt-in-and-never-breaks-the-audit]].

## Decision

1. Build the payload from finding metadata only (source, title, message, recommendation, dependency names, OS and Node version). No file contents and no `.env` values for `--ai-advisory` and `--explain`.
2. Redact known secret shapes (`redactSecretsInText`, and plain-semver-only dependency specs).
3. Run the secret detector over the **final** payload (`payloadContainsSecret`). If anything still looks like a secret, send nothing, print one line, and leave the audit result unchanged.
4. Print one notice per process, before the first request, naming what is about to leave the machine.

## Why

- Redaction is pattern based and will miss a format it does not know. The gate is a second, independent check on the text that would actually be sent, so a miss in step 2 fails closed instead of leaking.
- The notice is one stderr line and not a prompt, so CI is never blocked, yet nobody is surprised by the traffic.

## Consequences

- A skipped send is not an error: the exit code and the findings are the same with or without the advisory.
- `--ai-fix` is the exception to "no code is sent". It hides every literal and comment behind tokens (patterns miss too much in source code), and has its own payload, its own gate and its own notice, and `--dry-run` shows the request without sending it.

> ⚠️ Run the gate on the final string, after the prompt is assembled, not on the inputs. A secret can come in through any field of the template, and checking the pieces separately would skip the text the template adds.
