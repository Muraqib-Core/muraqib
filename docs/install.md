---
title: Installation
type: operation
created: 2026-11-04
updated: 2026-12-23
sources:
  - code: package.json
  - code: src/guard/engines/arktype-engine.ts
verified_at: 185e41e
---

# Installation

> Part of the [Muraqib documentation](../README.md).

## 🖥️ Requirements and supported platforms

Node >= 20.12 and npm >= 9; Git is required for the hooks and the git-tracked-file checks. CI tests Linux (Node 20.12, 22, 24 and 26). Windows and macOS: a CI job runs the full suite on both (Node 22, 24 and 26); the Node 22 runs are green on `main`, but neither has been observed on a real machine and Node 20.12 is not exercised there ([[windows]]). The CLI checks the running Node.js against the package's own `engines.node` at start and exits `2` with a message when it is too old. Supported project types and the platform limits are listed in [[limitations]].

Node versions below 22 are past end of life. On them `muraqib` and `muraqib-agent` still run, and print one warning line on stderr (stdout and exit codes do not change; the installed git hooks, which call `muraqib hook run`, stay quiet). Muraqib 2.0 will require Node 24.

## 📦 Usage from npm

The npm package is `@muraqib/core`. It installs two commands: `muraqib` (the audit) and `muraqib-agent`. Only the `latest` tag exists on npm.

```bash
# Install in your project, then audit it
npm install -D @muraqib/core
npx -p @muraqib/core muraqib audit

# Guided interactive mode (Clack)
npx -p @muraqib/core muraqib audit -i

# Without installing: run the same command and skip the npm install line.
# The -p is required: with two commands, npx cannot pick one.
```

> `npx @muraqib/core audit` does not work: npx looks for a command named `core` and the package has none.

In CI, pass `--no-interactive` and use `--fail-on warning` when warnings should block the build (see [[ci]] for choosing a level).
### Optional peer dependencies

The default install is lightweight. These packages are optional peer dependencies; install only what you use:

Generated from `package.json` (`peerDependencies`):

<!-- AUTO:peer-deps:start -->
| Package | Range | Kind | Install |
|---------|-------|------|---------|
| `@google/genai` | `^3.3.0` | optional | `npm i @google/genai` |
| `arktype` | `^3.0.6` | optional | `npm i arktype` |
| `valibot` | `^1.4.0` | optional | `npm i valibot` |
<!-- AUTO:peer-deps:end -->

Used for: `valibot` → `--engine valibot` / `ValibotEngine`; `arktype` → `--engine arktype` / `ArktypeEngine`; `@google/genai` → AI advisor (`--ai-advisory`, Gemini).

`zod` is installed with `@muraqib/core` because the built-in environment presets use it internally. If an optional package is missing, Muraqib fails with an actionable message such as `install valibot to use engine 'valibot'`; the AI advisor degrades gracefully (a one-time warning, audit continues). HTTP probes use the built-in `fetch`, so there is no HTTP client dependency.

> ⚠️ Never import an optional peer at module load time (`import type` is fine). `src/index.ts` re-exports the engines, so one static import breaks `import "@muraqib/core"` and every audit in the VS Code extension, whose bundle does not ship these packages. The CLI does not go through that entry point, so it keeps working and hides the fault.

### TypeScript for type-only cycle filtering

`typescript` 6 is installed with `@muraqib/core`. It is used to ignore import cycles that exist only in types (`DEPENDENCY_CIRCULAR`) and for the opt-in SQL injection analysis ([[sql-injection]]). There is nothing to install in the audited project, and Muraqib never loads a compiler from it. Details: [[limitations]].
