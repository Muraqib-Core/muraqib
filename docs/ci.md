---
title: CI/CD and workflow integration
type: operation
created: 2026-11-04
updated: 2026-12-23
sources:
  - code: .github/workflows/ci.yml
  - code: action.yml
verified_at: d89f527
---

# CI/CD and workflow integration

> Part of the [Muraqib documentation](../README.md). Workflow tables below are generated from `.github/workflows/`.

## 🔌 Fits where you work

<p align="center">
  <img src="assets/pipeline.svg" width="100%" alt="Write, Commit, Review, Ship: muraqib agent, muraqib hook install, muraqib audit --report, exit code 0.">
</p>

| Stage | Command | What happens |
|-------|---------|--------------|
| **Write** | `muraqib agent -p . --osv` | Your assistant gets a deterministic JSON report: issues sorted by severity, stable ids, no timestamps. |
| **Commit** | `muraqib hook install` | The pre-commit hook scans only the lines you stage and blocks credentials that are almost certainly real. |
| **Review** | `muraqib audit --report -o "$GITHUB_STEP_SUMMARY"` | A Markdown scorecard lands in the CI job summary; add `--fail-on warning` to gate on warnings. |
| **Ship** | `muraqib audit --no-interactive` | Exit code `0` means nothing blocks the build; `1` means blocking findings; `2` means a usage error (an unknown option or command, for example a typo); `3` means a scanner failed. |

```yaml
# .github/workflows/audit.yml (excerpt)
- name: Muraqib audit
  run: npx -p @muraqib/core muraqib audit --no-interactive --report -o "$GITHUB_STEP_SUMMARY"
```

## 🧩 GitHub Action

The repository root holds an `action.yml`, so a workflow can run the audit without writing the install and flags by hand:

```yaml
permissions:
  contents: read

steps:
  - uses: actions/checkout@v7
  - uses: Muraqib-Core/muraqib@v1
    with:
      fail-on: warning
```

| Input | Default | Effect |
|---|---|---|
| `path` | `.` | Project root (`--project`) |
| `fail-on` | `error` | `critical`, `error`, `warning` or `info` (`--fail-on`) |
| `environment` | empty | `build` or `prod` (`--env`) |
| `osv` / `docker` | `false` | Add the scan layer (`--osv` / `--docker`) |
| `report` | `true` | Write the Markdown scorecard to the job summary |
| `version` | the action's own | Version of `@muraqib/core` to run, for example `1.5.0` |
| `node-version` | `22` | Node.js to set up (20.12.0 or newer) |

The `exit-code` output carries the CLI exit code (`0` passed, `1` blocking findings, `2` usage error, `3` a scanner failed); the step fails with the same code. Pin `@v1` for fixes, a full tag such as `@v1.5.0` or a commit SHA for a fixed copy. Inputs are validated before anything runs and are never placed in the shell script, and the package is installed with install scripts turned off.

> ⚠️ **The workspace is untrusted input to `action.yml`.** The package is installed from the public registry into a new directory under `RUNNER_TEMP` and run by absolute path; `npx` or any `npm` command run from the workspace would pick up its `node_modules` and `.npmrc` (this is also why `setup-node` caching is off). The CLI itself must still start in the workspace: some report paths, such as image findings, are relative to the current directory.

### Choosing what fails the build

`--fail-on <critical|error|warning|info>` sets the lowest severity that exits `1` (default `error`, the long-standing behavior). `--fail-on-warning` is a synonym of `--fail-on warning`; with both, the stricter applies. A scanner failure (exit `3`) wins over any level.

| Project | Gate | Why |
|---|---|---|
| Clean, or new | `--fail-on warning` | Nothing is hidden, so new warnings are caught at once. |
| Legacy, with a backlog | `--fail-on critical` | Blocks only the worst findings today; move to `error`, then `warning`, as the backlog shrinks. |
| Any | not `--fail-on info` | It is accepted, but one informational item breaks the build, so it is not a useful gate. |

```yaml
- name: Muraqib audit
  run: npx -p @muraqib/core muraqib audit --no-interactive --fail-on warning
```

Prefer the editor? The [VS Code extension](../extension/README.md) runs the same engine, fills the **Problems** panel and
shows a status-bar counter. It never edits your code.

### 📊 Know where you stand

<p align="center">
  <img src="assets/scorecard.svg" width="100%" alt="Illustrative security scorecard: 80 out of 100, grade B. Security 100, Dependencies 88, Code Quality 92.">
</p>

_The image is an illustration of the layout, not the result of a real run._

`muraqib audit --report` turns findings into a single **0–100 score** with a grade, broken down by severity and domain.
The score is a pure function of the findings, so the same report always yields the same number. The full method is under
[Security scorecard](cli.md#security-scorecard---report----format-md).

## 🔁 CI/CD Pipeline

Workflows (generated from `.github/workflows/`):

<!-- AUTO:workflows:start -->
| Workflow | File | Triggers | Jobs |
|----------|------|----------|------|
| agent-v2 on Windows | `.github/workflows/agent-v2-windows.yml` | pull_request | `windows` |
| AI smoke | `.github/workflows/ai-smoke.yml` | workflow_dispatch, schedule | `doctor` |
| Audit | `.github/workflows/audit.yml` | push, pull_request, workflow_dispatch | `audit` |
| CI/CD Pipeline | `.github/workflows/ci.yml` | push, pull_request | `lint-and-build`, `test-and-coverage`, `self-audit`, `extension`, `mcp`, `install-smoke`, `cross-platform`, `action-smoke`, `quality-gate`, `package-contents`, `docs-check`, `security-scan` |
| CodeQL | `.github/workflows/codeql.yml` | push, pull_request, schedule | `analyze` |
| Commit Identity | `.github/workflows/commit-identity.yml` | pull_request | `check-commit-identity` |
| Docs | `.github/workflows/docs.yml` | push, schedule, workflow_dispatch | `refresh` |
| Release VS Code extension | `.github/workflows/extension-release.yml` | push | `release` |
| Website | `.github/workflows/pages.yml` | push, pull_request, workflow_dispatch | `build`, `deploy` |
| Release | `.github/workflows/release.yml` | push | `release` |
<!-- AUTO:workflows:end -->

### `.github/workflows/ci.yml` jobs

<!-- AUTO:ci-jobs:start -->
- **Lint and Build** (`lint-and-build`) (matrix: node-version 20.12.0, 22.x, 24.x, 26.x)
- **Test and Coverage** (`test-and-coverage`)
- **Self-Audit (muraqib audit)** (`self-audit`)
- **VS Code extension** (`extension`)
- **MCP server** (`mcp`) (matrix: os ubuntu-latest; node-version 20.12.0, 20.x, 22.x, 24.x, 26.x; include [object Object])
- **Install Smoke (npm pack)** (`install-smoke`)
- **${{ matrix.os }} / Node ${{ matrix.node-version }}** (`cross-platform`) (matrix: os windows-latest, macos-15-intel; node-version 22.x, 20.12.0, 24.x, 26.x; exclude [object Object], [object Object])
- **GitHub Action (action.yml)** (`action-smoke`)
- **Quality Gate** (`quality-gate`) - needs: `lint-and-build`, `test-and-coverage`, `cross-platform`, `self-audit`, `package-contents`, `security-scan`, `docs-check`, `extension`, `mcp`, `install-smoke`, `action-smoke`
- **Package Contents** (`package-contents`)
- **Generated Docs** (`docs-check`)
- **Security Scan** (`security-scan`)
<!-- AUTO:ci-jobs:end -->

Two jobs in `ci.yml` go beyond Linux. `cross-platform` runs type-check, build and the full suite (`vitest run --testTimeout=60000`) on `windows-latest` and `macos-15-intel` with Node 22.x, 24.x and 26.x; Node 20.12.0 is excluded there because npm does not install rolldown's native binding on those systems, so the Linux job covers 20.12.0. It also smoke-tests `audit` on `examples/demo-app` with the output piped to a file (exit `0` or `1` is accepted, a higher code fails; no ANSI escapes, and on Windows no non-ASCII characters), plus `resolve --help` and `--version`. It also pipes the audit into `scripts/check-ascii-pipe.mjs` and runs `scripts/smoke-resolve.mjs`, a real `muraqib resolve` with npm against a registry and OSV stand-in on `127.0.0.1`; these two steps have not yet run on Windows or macOS. It does not run lint. `action-smoke` runs the root `action.yml` against a freshly packed tarball: it must exit `0` on this repository and exit `1` on `examples/demo-app`. `quality-gate` waits for both. The `cross-platform` job has been defined in CI but not yet observed green on a real Windows machine (unverified; see [[windows]]).

Coverage thresholds (85%) are enforced by `vitest.config.ts`; the `docs-check` job fails a PR when generated documentation is stale, and the `Docs` workflow opens a refresh PR automatically after changes land on `main`/`develop`.

### Running Locally

```bash
# Verify CI passes locally
npm run type-check    # TypeScript strict check
npm run build         # Verify compilation
npm run lint          # ESLint validation
npm test              # Run all tests
npm run docs:check    # Generated docs are up to date
```
