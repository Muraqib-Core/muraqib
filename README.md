<div align="center">

<img src="docs/assets/hero.svg" alt="Muraqib (مراقب): the guardian for your dev environment" width="100%">

<br>

**Muraqib is a CLI audit for Node.js and TypeScript projects. It checks secrets, async bugs, dependencies, config, Docker, and performance in one report, with CI-ready exit codes.**

[العربية](docs/README.ar.md)

<!-- AUTO:badges:start -->
[![TypeScript](https://img.shields.io/badge/TypeScript-.x-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-20.12+-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Vitest](https://img.shields.io/badge/Vitest-5.x-729B1B?logo=vitest&logoColor=white)](https://vitest.dev)
[![CI/CD](https://img.shields.io/github/actions/workflow/status/Muraqib-Core/muraqib/ci.yml?branch=main&label=CI%2FCD&logo=github)](https://github.com/Muraqib-Core/muraqib/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-ISC-yellow.svg)](LICENSE)
<!-- AUTO:badges:end -->

<br>

[Install](#install-in-30-seconds) &nbsp;·&nbsp; [Demo](#demo-walkthrough) &nbsp;·&nbsp; [Checks](#what-it-checks) &nbsp;·&nbsp; [Exit codes](#exit-codes) &nbsp;·&nbsp; [VS Code](#vs-code-extension) &nbsp;·&nbsp; [Limitations](#limitations) &nbsp;·&nbsp; [Docs](#documentation)

</div>

<p align="center">
  <a href="docs/assets/muraqib-promo.mp4" title="Watch the full video">
    <img src="docs/assets/promo-trailer.gif" width="860" alt="Muraqib promo highlights. Select to watch the two-minute video with sound.">
  </a>
  <br>
  <a href="docs/assets/muraqib-promo.mp4">▶ Watch the two-minute video (with sound)</a>
</p>

## Install in 30 seconds

Needs Node.js >= 20.12 and npm >= 9. Git is needed for the hooks and for checks of git-tracked files.

Node.js 20 is past end of life. It still works, but the CLI prints a one-line warning on stderr, and Muraqib 2.0 will require Node.js 24.

```bash
npm i -D @muraqib/core && npx -p @muraqib/core muraqib audit
```

In a pnpm project use pnpm, because `npm i` can fail on its dependency tree (add `-w` at a workspace root):

```bash
pnpm add -D @muraqib/core && pnpm exec muraqib audit
```

No install? Run it once with the `-p` form. The `-p` is required: the package has two commands (`muraqib` and `muraqib-agent`), so `npx` cannot choose one.

```bash
npx -p @muraqib/core muraqib audit
```

<p align="center">
  <img src="docs/assets/terminal.svg" width="100%" alt="Terminal running muraqib audit on the demo app: twelve guards report one by one, ending with 14 issues: 1 critical, 3 errors, 7 warnings, 3 info, and exit code 1.">
</p>

> The output above is `muraqib audit` on [`examples/demo-app`](examples/demo-app/README.md), a project with seeded flaws. Flags and optional peer dependencies are in [docs/install.md](docs/install.md) and [docs/cli.md](docs/cli.md).

## Try it in 60 seconds

Audit the seeded demo project with the published package. No build step is needed:

```bash
git clone --depth 1 https://github.com/Muraqib-Core/muraqib.git
cd muraqib/examples/demo-app
npx -p @muraqib/core muraqib audit --no-interactive
```

Expected result (checked from a fresh clone against `@muraqib/core` 1.9.0): the exit code is `1` and the summary reads:

```text
  Total Issues:  14
  🔴 Critical:   1
  🟠 Error:      3
  🟡 Warning:    7
  🔵 Info:       3
```

Exit code `1` is expected here: the demo is built to contain one critical finding and several error findings. To see the expected `--report` without running anything, open [tests/golden/demo-app/expected-report.md](tests/golden/demo-app/expected-report.md).

## Demo walkthrough

`examples/demo-app` is an audit target with 14 deliberately seeded findings. It is not meant to compile. From a clone of this repository (the `main` branch, which can be ahead of the published package), after `npm ci && npm run build`:

**1. Audit it.**

```bash
cd examples/demo-app
node ../../bin/muraqib.js audit --no-interactive
```

```text
  Total Issues:  14
  🔴 Critical:   1
  🟠 Error:      3
  🟡 Warning:    7
  🔵 Info:       3
```

The exit code is `1` (a critical or error finding exists).

**2. Read the score.**

```bash
node ../../bin/muraqib.js audit --report
```

```text
**Overall score: 17/100 (grade F)**
```

**3. Fix what is safe to fix, on a copy.** The agent changes files and creates a branch, so never run it on the repository itself:

```bash
cp -r . /tmp/demo-copy && cd /tmp/demo-copy
git init && git add -A && git commit -m init
node /path/to/muraqib/bin/muraqib-agent.js run --yes
node /path/to/muraqib/bin/muraqib.js audit --report
```

```text
Issues: 14 -> 10  (critical 1 -> 0, error 3 -> 2, warning 7 -> 5, info 3 -> 3)
Fixes applied: 3 of 4 accepted (1 no longer needed: an applied fix already covered it)
```

```text
**Overall score: 60/100 (grade D)**
```

`muraqib-agent run` audits, verifies each fix on a temporary copy, asks once (`--yes` skips the question), applies the fixes on a new git branch and audits again. Nothing is committed or pushed. Run `muraqib-agent run --dry-run` first to see the plan without writing anything. Details: [docs/agent-v2.md](docs/agent-v2.md).

## What it checks

A plain `muraqib audit` runs 12 modules. The rest need a URL, a flag or an environment variable. The full list is in [docs/REFERENCE.md](docs/REFERENCE.md) (generated) and [docs/guards.md](docs/guards.md).

| Guard | Looks for | Severity |
|---|---|---|
| `secret-guard` | Hardcoded secrets, in source and in staged lines | critical (live-looking), warning (ambiguous) |
| `async-guard` | Floating promises, missing `await`, callback hell | error, warning |
| `dependency-guard` | Circular imports, duplicate and outdated packages, deprecated APIs | warning (duplicate packages: info) |
| `compatibility-guard` | Node engine ranges, end-of-life runtimes, peer dependencies, deprecated packages | error, warning |
| `config-guard` | Config and env files: missing or invalid values, unsafe settings, missing `package.json` fields | critical, error, warning, info |
| `env-docs-guard` | Variables read in source but missing from `.env.example` | warning |
| `security-patterns-guard` | `eval`, shell, SQL and `$where` built from request input (error); disabled TLS, weak signing secrets, SSRF, open redirect, XSS, operator injection, MD5/SHA-1 or plain-text passwords, unsafe session cookies (warning) | error, warning |
| `docker-guard` | Dockerfile, compose and `.dockerignore` rules | varies by rule |
| `dead-code-guard` | Empty functions, unreachable branches, unused exports | warning, info |
| `react-guard` | `async` callback given to `useEffect` | warning |
| `image-guard` | Oversized images and non-optimal formats | warning |
| `memory-guard` | Heap, RSS and external memory of the Muraqib process | warning, error, critical |

Opt-in or URL-based: `sql-injection-guard` (`--modules sql-injection-guard`, [docs/sql-injection.md](docs/sql-injection.md)), `bundle-budget-guard` (14 KB first-round-trip budget), `security-guard`, `network-latency-guard`, `http-optimizer-guard`, `render-blocking-guard`, `cache-performance-guard`, `env-guard`; and the scan layer behind `--osv`, `--docker` and `--ai-advisory`.

## Exit codes

| Code | Meaning |
|---:|---|
| `0` | No blocking findings. Warnings and info items do not fail the run. |
| `1` | At least one finding at or above `--fail-on` (default `error`: `critical` or `error`). `--fail-on warning` or `--fail-on-warning` adds warnings. A guard that crashes is reported as a `GUARD_ERROR` (severity error), so it also exits `1`. |
| `2` | Usage error: an unknown option or command (for example a mistyped `--fail-on-warnning`), or an invalid `--fail-on` value. Nothing is audited. |
| `3` | A scanner failed, so the result is not reliable. Takes precedence over `1`. |
| `130` | Interactive mode (`-i`) cancelled by the user. |

Codes `0`, `1` and `3` are computed in `src/core/audit-exit-code.ts`; `2` is the usage error (`src/shared/usage-error.ts`); `130` is the interactive cancel ([docs/cli.md](docs/cli.md)). `muraqib-agent` has its own codes: see [docs/agent-v2.md](docs/agent-v2.md).

## Configuration

| What | How |
|---|---|
| Hide files or paths | List them in `.muraqibignore` at the project root (gitignore syntax). The report prints how many issues it hid. Secret findings are still listed by location, and a critical one still fails the run in CI. `--no-ignore` disregards the file. |
| Silence one line | Add `muraqib-ignore-secret`, `muraqib-ignore-env`, `muraqib-ignore-security`, `muraqib-ignore-react` or `muraqib-ignore-dead` on that line (or the line above it, where the guard page says so). A suppressed secret stays listed, and a critical one still fails the run in CI. |
| Leave modules out | `--skip-modules secret-guard,env-docs-guard`. `--modules a,b` runs only those. |
| Check the packages of a monorepo | `--workspaces`: also checks the `package.json`, `tsconfig.json`, `.env` files and own lock file of every nested package. See [docs/cli.md](docs/cli.md). |
| Adopt it on an existing project | `muraqib audit --update-baseline` once, commit `.muraqib-baseline.json`, then `muraqib audit --baseline .muraqib-baseline.json` in CI: only new findings fail the run. `--prune` removes what you have fixed from the file. See [docs/cli.md](docs/cli.md). |
| Choose what fails the run | `--fail-on <critical\|error\|warning\|info>` (default `error`). `--fail-on warning` for a clean project; `--fail-on critical` for a legacy one, then tighten step by step. `--fail-on-warning` is a synonym of `--fail-on warning`. See [docs/ci.md](docs/ci.md). |
| No prompts or spinner (CI) | `--no-interactive`. |
| Choose the folder | `-p, --project <path>`. |

Output formats (`--format json|text|html|csv|md|sarif`, `--report` for the 0-100 scorecard) and every other flag: [docs/cli.md](docs/cli.md) or `muraqib --help`.

## Quality

CI enforces a minimum of 85% coverage (lines, functions, branches, statements). On 2026-12-24 the suite had 6,211 tests in 375 files, with 97.8% line and 90.6% branch coverage. Reproduce with `npm run test:coverage`.

- **Offline:** A default audit makes no network connection (verified, see [docs/validation.md](docs/validation.md)); the flags `--osv`, `--docker`, `--env`, and `--engine` enable the scan layer and need network access.
- **Validation:** audits of 8 pinned public repositories, the offline evidence and a manual triage of findings are described in [docs/validation.md](docs/validation.md).

## Limitations

- `memory-guard` measures the Muraqib process itself, not your application.
- Docker image checks need `docker` and `trivy`; `--osv` needs network access.
- Linux is the platform with proven CI runs. Windows and macOS are expected to work and a CI job now runs the full test suite on both, but it has not yet been observed green on a real Windows machine (details: [docs/windows.md](docs/windows.md)).
- Security checks are lexical (regex), not data-flow, by default. The opt-in `--modules sql-injection-guard` follows request input to SQL within one file; imports across files are not followed.

The full list, with the file behind each item, is in [docs/limitations.md](docs/limitations.md).

## Positioning

Muraqib complements ESLint, CodeQL and `npm audit`; it does not replace them. It adds one report that also covers configuration, Docker, environment variables and project health, with exit codes for CI and a JSON report for AI agents. Apart from the opt-in SQL injection module it does no data-flow analysis, and it covers only Node.js, TypeScript and JavaScript.

## Fits where you work

| Stage | Command | What happens |
|---|---|---|
| **Write** | `muraqib agent -p .` | A deterministic JSON report for your assistant: issues sorted by severity with stable ids. Add `--osv` to include dependency advisories (needs network). |
| **Commit** | `muraqib hook install` | The pre-commit hook scans only the lines you stage and blocks credentials that are almost certainly real. |
| **Review** | `muraqib audit --report -o "$GITHUB_STEP_SUMMARY"` | A Markdown scorecard in the CI job summary. |
| **Ship** | `muraqib audit --no-interactive` | The exit code gates the build. |

```yaml
# .github/workflows/audit.yml (excerpt)
- name: Muraqib audit
  run: npx -p @muraqib/core muraqib audit --no-interactive --report -o "$GITHUB_STEP_SUMMARY"
```

- Install Muraqib before the hook (`npm i -D @muraqib/core`): an `npx` run alone leaves the hook nothing to call, and `hook install` warns about it.
- The pre-commit hook does not block when Muraqib itself cannot run: a missing binary or exit status 2, 3 or 127 is allowed with a warning (`tests/unit/hooks/hook-script.spec.ts`).
- AI features are opt-in. `--ai-advisory` and `muraqib-agent --explain` never send file contents; `muraqib-agent fix --ai-fix` does send a few lines of code around compiler errors (redacted, with a notice, never without the flag; `--ai-fix --dry-run` prints the request instead). `--explain` sends the file path and line number of each finding, `--ai-advisory` sends no file paths. Both redact text before sending and abort the call, sending nothing, if a secret still survives redaction (`tests/unit/ai/advisor.spec.ts`, `tests/unit/agent-v2/explain/explainer.spec.ts`). `--ai-advisory` also sends dependency names with plain version ranges and env variable names; the exact fields per flag are listed in [docs/limitations.md](docs/limitations.md#what-is-sent-to-gemini).
- If an AI feature does not answer, run `muraqib ai doctor`: it checks key, `@google/genai`, network and the models your key can use, and when the built-in Gemini names are dead the AI features pick a working model from your key's own list (untested with a real key; see [docs/ai.md](docs/ai.md#which-model-is-used-and-muraqib-ai-doctor)).

## VS Code extension

The same engine inside VS Code: findings in the Problems panel, a status bar counter and a report view (English and Arabic). It never edits your code.

```bash
code --install-extension muraqib-core.muraqib-vscode
```

Or search **Muraqib** in the Extensions view, then run **Muraqib: Run Audit** from the Command Palette. Details: [extension/README.md](extension/README.md).

## Documentation

> Facts such as versions, guards, CLI flags, scripts and workflows are **generated** from the source (`npm run docs:generate`). Blocks marked `<!-- AUTO:... -->` and `docs/REFERENCE.md` must not be edited by hand.

- [docs/install.md](docs/install.md) - Install from npm, optional peer dependencies
- [docs/cli.md](docs/cli.md) - Commands, options, scorecard, hooks, interactive mode
- [docs/guards.md](docs/guards.md) - What each guard checks, BaseGuard architecture
- [docs/agent-v2.md](docs/agent-v2.md) - `muraqib-agent`: ranked plan, verified fixes, optional Gemini
- [docs/ai.md](docs/ai.md) - Using Muraqib from AI agents (Claude Code, Cursor, MCP clients)
- [docs/ci.md](docs/ci.md) - Workflow integration and the CI/CD pipeline
- [docs/limitations.md](docs/limitations.md) - The full list of limitations
- [docs/validation.md](docs/validation.md) - Real-project runs, offline evidence, manual triage
- [docs/development.md](docs/development.md) - Local development, scripts, tests
- [docs/REFERENCE.md](docs/REFERENCE.md) - Generated reference
- [ARCHITECTURE.md](ARCHITECTURE.md), [API.md](API.md), [CHANGELOG.md](CHANGELOG.md)

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. Before a pull request: `npm run type-check && npm run build && npm run lint && npm test`.

## License

ISC © [Aya Almadhon](https://github.com/Ayaalmadhon2004) & [Jenan](https://github.com/Jenan04)

<p align="center">
  <a href="https://github.com/Muraqib-Core/muraqib"><img src="docs/assets/footer.svg" width="100%" alt="Trust the code. Check it anyway. npx -p @muraqib/core muraqib audit"></a>
</p>
