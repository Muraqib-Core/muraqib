---
name: release-audit
description: One full pass over Muraqib that ends in a single ranked list of release blockers. Run by hand before a release.
disable-model-invocation: true
---

# Release audit

Goal: one complete list, found once, then a frozen scope. Report only. Change no code.

## 1. Gates (run all, keep only exit codes and failure lines)

`npm ci`, then `npm run type-check`, `type-check:tests`, `build`, `lint`, `test:coverage`,
`precision`, `docs:check`, `self-audit`, and `npm audit`. In `extension/`: `npm ci`,
`npm run type-check`, `lint`, `test`. Any failure is a blocker.

## 2. What the gates cannot see

Run these three skills in report-only mode: `hostile-input`, `rule-accuracy`, `ship-check`.
Read `docs/index.md` and `docs/limitations.md` first. A limit documented there is not a new finding.
Search with grep and open only the files that match. Do not read all of `src/`.

## 3. Report

Every finding needs a command or input that reproduces it. No reproduction, no finding.

| Level | Meaning |
|---|---|
| BLOCKER | Runs code from the audited project, leaks a secret, edits the wrong file, crashes or fails to install, or reports a false `critical` on an ordinary project |
| AFTER | Real, but does not stop the release |

For each: level, `file:line`, reproduction, the class it belongs to, and the other places of
the same class. End with one verdict: **READY** (no blockers) or **NOT READY** (the list).

## Scope freeze

After the report, only BLOCKER items are fixed before the release, each with `fix-root-cause`.
Then rerun step 1 and the reproductions. Do not start a new open-ended review.
