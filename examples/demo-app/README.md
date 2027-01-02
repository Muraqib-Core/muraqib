# demo-app

An audit target for Muraqib Core. It contains deliberately seeded flaws so every
demo and test starts from the same 14 findings.

> **This project is intentionally not meant to compile or run.** `express`, `db`
> and the API it calls do not exist here. Do not install it and do not fix it by
> hand: its only job is to be audited.

## Seeded flaws

| Guard | Flaw | File |
| --- | --- | --- |
| secret-guard | hardcoded API key (critical) | `src/server.ts` |
| async-guard | floating `fetch` Promise; missing `await` | `src/users.ts`, `src/server.ts` |
| dependency-guard | circular import `users` <-> `helper` | `src/users.ts`, `src/helper.ts` |
| compatibility-guard | `engines.node >=14`; replaceable `node-fetch` | `package.json` |
| security-patterns-guard | SQL built from `req.query` | `src/server.ts` |
| docker-guard | `FROM node:latest`, no `USER` | `Dockerfile` |
| env-docs-guard | `DATABASE_URL` missing from `.env.example` | `src/server.ts` |
| config-guard | no `description`, `license` or `test` script | `package.json` |
| dead-code-guard | unused export | `src/users.ts` |

## Demo script

Run these from the repository root after `npm ci && npm run build`. Use
`npx -p @muraqib/core muraqib ...` instead of `node bin/muraqib.js ...` if the package is installed.

### 1. Audit

```bash
cd examples/demo-app
node ../../bin/muraqib.js audit --no-interactive
```

Expected summary (exit code 1):

```text
  Total Issues:  14
  🔴 Critical:   1
  🟠 Error:      3
  🟡 Warning:    7
  🔵 Info:       3
```

### 2. Scorecard

```bash
node ../../bin/muraqib.js audit --report
```

Expected: `Overall score: 17/100 (grade F)`.

### 3. Fix on a copy, then audit again

The agent changes files and creates a branch, so run it on a git copy, never on
the repository itself:

```bash
cp -r . /tmp/demo-copy && cd /tmp/demo-copy
git init && git add -A && git commit -m init
node /path/to/muraqib/bin/muraqib-agent.js run --yes
node /path/to/muraqib/bin/muraqib.js audit --report
```

Expected from the agent:

```text
Issues: 14 -> 10  (critical 1 -> 0, error 3 -> 2, warning 7 -> 5, info 3 -> 3)
Fixes applied: 3 of 4 verified (1 no longer needed: an applied fix already covered it)
```

Expected from the second report: `Overall score: 60/100 (grade D)`.

### 4. Fallback

If step 3 fails (no git, dirty tree, a different Node version), show the
step 1 output and the step 2 report only. They are the same on every run.

## Tests

`tests/unit/examples/demo-app.spec.ts` audits this folder and compares the
result with `tests/golden/demo-app/expected-findings.txt`. If you change a seed,
update that file in the same commit.
