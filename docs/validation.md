---
title: Real-project validation
type: operation
created: 2026-12-16
updated: 2026-12-16
sources:
  - code: validation/run.sh
  - code: validation/corpus.tsv
  - code: validation/offline-check.sh
  - code: validation/triage.csv
verified_at: dcdd3de
---

# Real-project validation

> Part of the [Muraqib documentation](../README.md). Everything below comes from runs made for this page; the scripts and the corpus are in [`validation/`](../validation/README.md), so every number can be reproduced.

## Purpose

Answer four questions with measurements rather than claims: does Muraqib finish on real projects of different size, how long and how much memory does it need, does a default audit stay offline, and how many of the error and warning findings on real code are correct.

## Method

- **Code under test:** Muraqib 1.4.1 built from commit `dcdd3de` (`origin/main` when the run was made), via `npm ci && npm run build` and `node bin/muraqib.js`.
- **Command per repository:** `muraqib audit --project <clone> --no-interactive --format json`, wrapped by `validation/measure.py` for wall time and peak resident memory (`wait4`, largest process of the tree). Dependencies of the audited repositories are not installed.
- **Reproduce:** `sh validation/run.sh` (needs git, node >= 22, python3, network access to github.com).
- **Machine:** cloud container, 4 vCPU Intel Xeon @ 2.30 GHz, 15 GiB RAM, Linux 6.18, Node v22.23.5. One machine only.
- **Corpus:** 8 public repositories, each fetched at a pinned full commit SHA (`validation/corpus.tsv`; the script aborts on a SHA mismatch).

| Repository | Commit | Kind |
|---|---|---|
| chalk/chalk | `72110019e147` | small terminal library |
| sindresorhus/execa | `6f856d55bd3e` | medium Node library |
| expressjs/express | `43fca52d28a4` | Express framework |
| fastify/fastify | `87b14fe8c232` | Fastify framework |
| santiq/bulletproof-nodejs | `7ce1b4690c4e` | Express + TypeScript API application |
| alan2207/bulletproof-react | `9506629ed003` | React application samples |
| trpc/trpc | `5f78df5dc8a6` | TypeScript monorepo |
| nestjs/nest | `5fefcc536abc` | large TypeScript monorepo |

None is an intentionally vulnerable application. The set was chosen for variety and was not tuned to the results.

## Results

The full run was made twice on a fresh clone of the branch. Time and memory are shown as run 1 / run 2. "Source files" counts git-tracked `.ts .tsx .js .jsx .mjs .cjs .mts .cts` files, `.d.ts` excluded. Exit code `1` means at least one critical or error finding exists ([cli](cli.md)).

| Repository | Source files | Time (s) | Peak RSS (MiB) | Exit | Critical | Error | Warning | Info | Total |
|---|---|---|---|---|---|---|---|---|---|
| chalk | 16 | 0.31 / 0.28 | 82.8 / 83.8 | 0 | 0 | 0 | 0 | 1 | 1 |
| execa | 605 | 0.66 / 0.65 | 118.7 / 118.4 | 1 | 0 | 5 | 0 | 0 | 5 |
| express | 142 | 0.38 / 0.38 | 108.7 / 109.4 | 0 | 0 | 0 | 1 | 1 | 2 |
| fastify | 294 | 0.51 / 0.56 | 115.6 / 115.1 | 0 | 0 | 0 | 4 | 1 | 5 |
| bulletproof-nodejs | 28 | 0.29 / 0.31 | 88.5 / 88.0 | 0 | 0 | 0 | 10 | 89 | 99 |
| bulletproof-react | 440 | 0.84 / 0.65 | 106.0 / 111.6 | 1 | 0 | 3 | 8 | 4 | 15 |
| trpc | 1327 | 1.61 / 1.53 | 154.0 / 153.0 | 1 | 1 | 5 | 8 | 374 | 388 |
| nest | 2397 | 2.36 / 2.09 | 166.6 / 168.8 | 1 | 0 | 94 | 31 | 228 | 353 |
| **Total** | 5249 | | | | 1 | 107 | 62 | 698 | 868 |

- **Determinism:** the finding counts of run 2 equal run 1 for every repository and guard, and `node validation/compare.mjs` reports identical `issues` for all eight (only timestamps, durations and the memory-guard message differ).
- **By guard (all repositories):** dependency-guard 701, dead-code-guard 102, async-guard 24, config-guard 20, secret-guard 11, env-docs-guard 7, compatibility-guard 1, docker-guard 1, security-patterns-guard 1.
- **Crash found:** on trpc `docker-guard` crashed with `Cannot read properties of null (reading 'services')`, reported as a `GUARD_ERROR`. The cause is `examples/tanstack-start-sse-chat/docker-compose.yaml`, which contains only comments. It is a defect in Muraqib, not in trpc, and is counted in the error total above.

## Offline claim

> A default audit makes no network connection. The flags `--osv`, `--docker`, `--env` and `--engine` enable the scan layer and need network access.

Evidence, produced by `sh validation/offline-check.sh` (commands in [validation/README.md](../validation/README.md#offline-check)), on `examples/demo-app`:

| Check | Result |
|---|---|
| `unshare -rn node bin/muraqib.js audit --no-interactive` (namespace with only a down `lo`) | exit 1, 14 findings (1 critical, 3 error, 7 warning, 3 info), identical to a run with network |
| the same audit under `strace -f -e trace=connect` | 0 `connect()` calls of any kind, 0 that are not `AF_UNIX` |
| `muraqib-agent run --yes` on a git copy of `examples/demo-app`, inside the namespace, under `strace -f -e trace=connect` | exit 0, 0 `connect()` calls, 0 not `AF_UNIX` |
| the same audit with each of `--osv`, `--docker`, `--env build`, `--engine zod` inside the namespace | all four fail closed: exit 3, one `OSV scan failed` error, diagnostic `getaddrinfo EAI_AGAIN api.osv.dev`. With network access `--docker` and `--env build` ran with `osv: success` |
| control: `strace` on a deliberate local TCP `connect()` | 1 non-`AF_UNIX` call seen, so the method can detect one |

Limits of this evidence: it covers the demo project and the commands above, on one kernel. `strace -e trace=connect` sees `connect()` only (a UDP `sendto()` without a prior `connect()` would not appear; the namespace check covers that case because nothing is reachable). Other flags (`--ai-advisory`, `--docker-native`) and the `image` and `runtime` commands were not checked.

## Manual triage

**What was labelled.** 60 findings drawn at random from the 170 critical/error/warning findings of run 1 (info excluded), seed `20261216` (`node validation/sample.mjs <results> 20261216 60`). Labels, written by one person, with one line of reasoning each in [`validation/triage.csv`](../validation/triage.csv):

- **TRUE POSITIVE:** the claim is correct for this code.
- **FALSE POSITIVE:** the claim is wrong for this code, or the code is a fixture or example that nobody would fix.
- **UNCLEAR:** the claim is correct but whether it matters is a maintainer decision.

For `DEPENDENCY_CIRCULAR`, every edge of the reported cycle was opened. An import that is used only as a type is erased by `tsc` (no `verbatimModuleSyntax` or `isolatedModules` in the nest tsconfig; the classes involved carry no decorators, so `emitDecoratorMetadata` adds no runtime reference), so one such edge means the cycle does not exist at runtime.

**Result: 10 true positive, 46 false positive, 4 unclear.**

| Rule | n | True | False | Unclear | Share true (n) |
|---|---|---|---|---|---|
| `DEPENDENCY_CIRCULAR` | 36 | 5 | 31 | 0 | 5 of 36 |
| `ASYNC_CALLBACK_HELL` | 8 | 0 | 7 | 1 | 0 of 8 |
| `DEPENDENCY_DEPRECATED_API` | 3 | 0 | 3 | 0 | 0 of 3 |
| `ENV_EXAMPLE_MISSING` | 3 | 0 | 1 | 2 | 0 of 3 |
| `SECRET_PASSWORD` | 2 | 0 | 2 | 0 | 0 of 2 |
| `ASYNC_THEN_WITHOUT_CATCH` | 2 | 2 | 0 | 0 | 2 of 2 |
| `CONFIG_TRACKED_ENV_FILE` | 2 | 0 | 1 | 1 | 0 of 2 |
| `compat-node-engine-mismatch` | 1 | 1 | 0 | 0 | 1 of 1 |
| `CONFIG_MISSING_CONFIG` | 1 | 1 | 0 | 0 | 1 of 1 |
| `ENV_UNDOCUMENTED` | 1 | 1 | 0 | 0 | 1 of 1 |
| `GUARD_ERROR` | 1 | 0 | 1 | 0 | 0 of 1 |

What the labels say:

- **`DEPENDENCY_CIRCULAR`:** 35 of the 36 sampled findings are in nest, 1 in execa. 31 are false because at least one edge of the cycle imports only types (constructor parameter types, interfaces). 5 are real runtime cycles: execa's `outgoing.js -> strict.js -> send.js` (functions called at runtime), nest's `common/index.ts` barrel cycle through `HttpStatus`, and three that are deliberate `forwardRef` cycles in nest's test fixtures. The sample contains the same underlying cycles several times (the guard reports one finding per file in a cycle), so the 36 are not independent.
- **`ASYNC_CALLBACK_HELL`:** a single-line heuristic (three closing parentheses and a `callback` argument). In the 8 sampled lines 7 are event-listener wrappers or promise-to-callback bridges that an API contract requires.
- **`SECRET_PASSWORD`, `CONFIG_TRACKED_ENV_FILE`:** the sampled hits are test and tutorial fixtures or example env files.
- **`GUARD_ERROR`:** the crash described under Results.

**Caveats.**

- One labeler (the author of this page), no second opinion, no inter-rater agreement. Reasonable people would label some `UNCLEAR` and `FALSE POSITIVE` rows differently.
- 60 findings is a small sample. Shares for rules with n of 1 to 3 carry almost no information, and a rule with n = 0 was not tested at all (for example `ASYNC_FLOATING_PROMISE`, `CONFIG_UNSAFE_SETTING`, `UNREACHABLE_CODE`, `SEC_WEAK_SECRET`).
- The pool is dominated by nest (93 of the 98 `DEPENDENCY_CIRCULAR` findings come from it), so the overall 10-of-60 figure mostly describes nest's cycles and must not be read as a general precision of Muraqib. No overall precision figure is given for that reason.
- Only critical, error and warning findings were drawn; the 698 info findings were not triaged. The single critical finding (trpc, `CONFIG_EXPOSED_SECRET` on a tracked `.env`) was not in the sample.

## What is not measured

- **Recall on real projects.** Nothing here shows what Muraqib misses. The only recall evidence is the 14 findings seeded into `examples/demo-app`, which the golden tests check; seeds written by the tool's authors say little about real defects.
- **Secret detection.** Public, clean repositories contain almost no live secrets, so the real-project findings of `secret-guard` can only be false positives or fixtures. Detection of real secrets is not validated here.
- **Other tools.** No comparison with ESLint, Semgrep, gitleaks or similar.
- **Other machines and larger inputs.** One machine, runs of at most 2.4 s and 169 MiB, largest corpus project 2397 source files. No Windows or macOS run, no project with dependencies installed.
- **Quality of the scan layer.** Only its offline behaviour (fail closed) was checked, not the correctness of OSV, Docker or env findings.
