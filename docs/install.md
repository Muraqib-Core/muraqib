---
title: Installation
type: operation
created: 2026-11-04
updated: 2026-12-23
sources:
  - code: package.json
verified_at: 5f03f70
---

# Installation

> Part of the [Muraqib documentation](../README.md).

## 🖥️ Requirements and supported platforms

Node >= 20.12 and npm >= 9; Git is required for the hooks and the git-tracked-file checks. CI tests Linux (Node 20.12 and 22). Windows and macOS are expected to work and a CI job runs the full suite on both, but it has not yet been observed green on a real Windows machine ([[windows]]). Supported project types and the platform limits are listed in [[limitations]].

## 📦 Usage from npm

The npm package is `@muraqib/core`. It installs two commands: `muraqib` (the audit) and `muraqib-agent`. Only the `latest` tag exists on npm.

```bash
# Install in your project, then audit it
npm install -D @muraqib/core
npx muraqib audit

# Guided interactive mode (Clack)
npx muraqib audit -i

# Without installing (the -p is required: with two commands, npx cannot pick one)
npx -p @muraqib/core muraqib audit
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

### TypeScript for type-only cycle filtering

`typescript` 6 is installed with `@muraqib/core`. It is used to ignore import cycles that exist only in types (`DEPENDENCY_CIRCULAR`) and for the opt-in SQL injection analysis ([[sql-injection]]). There is nothing to install in the audited project, and Muraqib never loads a compiler from it. Details: [[limitations]].
