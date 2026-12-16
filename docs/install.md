---
title: Installation
type: operation
created: 2026-11-04
updated: 2026-11-04
sources:
  - code: package.json
verified_at: f39b88d
---

# Installation

> Part of the [Muraqib documentation](../README.md).

## 🖥️ Requirements and supported platforms

Node >= 20.12 and npm >= 9; Git is required for the hooks and the git-tracked-file checks. CI tests Linux (Node 20.12 and 22); on Windows the agent test suite runs in CI; macOS is expected to work but is not tested. The full list of supported project types is in the [README](../README.md#️-supported-platforms).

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

In CI, pass `--no-interactive` and use `--fail-on-warning` when warnings should block the build.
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
