# `muraqib-agent ask`

Decision record and usage of the model-driven loop.

## Job, and how we know it works

**Job:** fix problems in a Node.js/TypeScript project without breaking anything.

It succeeds when, on the built-in evaluation and on the tests here: no fix is wrong, every kept fix passed its
checks, and nothing is written without a person's `y`.

## Rules, and where each one is enforced

| Rule | Where |
| --- | --- |
| "Verified" only from checks: applied, gone in a final audit, `tsc` and tests run and passed | `verdict.ts` |
| A check that did not run is `COULD NOT VERIFY`, never a pass | `verdict.ts` |
| Three tools, none takes a path, command or approval | `tools.ts` |
| At most 10 model requests, 5 tool calls per request | `loop.ts` |
| A failed tool returns to the model with `is_error` | `loop.ts` |
| Nothing is written without `y` at a terminal; there is no `--yes` | `cli.ts`, `tools.ts` |
| The user brings the key (`GEMINI_API_KEY`); it is redacted from everything sent or traced | `cli.ts`, `safe.ts` |
| Every step is traced as JSON lines, outside the project | `trace.ts` |
| A mistake becomes a test in `tests/unit/agent-v2/ask` or a case in `eval/` | process |

## Usage

```bash
muraqib-agent ask "fix the floating promises" --project .
```

## Limits

- **Never run against the real Gemini service.** The loop is tested with a scripted model, the adapter with a
  fake request function. How a real model picks tools, and whether the request format is accepted, is unverified.
- A project without TypeScript checking or without a test script can never reach `VERIFIED`.
- "Verified" means the available checks passed. It is not a proof that the change is right.
- Fixes that need a decision are left to `muraqib-agent fix`.
- Not built: memory, scheduled runs, multiple users.
