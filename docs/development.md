---
title: Development
type: operation
created: 2026-11-04
updated: 2026-12-22
sources:
  - code: package.json
verified_at: 185e41e
---

# Development

> Part of the [Muraqib documentation](../README.md). See also [CONTRIBUTING.md](../CONTRIBUTING.md) and [ARCHITECTURE.md](../ARCHITECTURE.md).

## 🛠️ Local development
```bash
# Clone the repository
git clone https://github.com/Muraqib-Core/muraqib.git
cd muraqib

# Install dependencies
npm install

# Build TypeScript
npm run build

# Run tests
npm test
```

## ⚙️ Repository scripts <sub>(from a clone)</sub>
```bash
# Audit a running app (needs a server on http://localhost:3000, see below)
npm run audit

# Audit this repository with its own CLI (no server needed)
npm run self-audit

# Run test suite
npm test

# Run tests with coverage (fails below the 85% thresholds)
npm run test:coverage

# Lint code
npm run lint

# Type check the sources and the tests
npm run type-check && npm run type-check:tests

# Check that the generated docs are current (npm run docs:generate rewrites them)
npm run docs:check

# Check that no guarded rule's precision got worse (reads validation/precision-baseline.json, see [[validation]])
npm run precision

# Audit this repository with the OSV advisory scan added (needs network)
npm run scan
```

The scripts `dev` and `audit:demo` no longer exist (they pointed at files that are not there). To try the audit on a project with known flaws, use `examples/demo-app` as described in its README; `.muraqibignore` keeps it out of the repository's own self-audit.

> `npm run audit` runs the CLI with `--url http://localhost:3000 --security-url http://localhost:3000`, so it **requires a server listening on localhost:3000**. Without one the Network and Security modules fail (`ECONNREFUSED`) and the command exits with code 1. Start the sample server first with `npm run dev-server` in another terminal, or use `npm run self-audit`, which needs no server.

## 🧪 Testing

### Running Tests

```bash
# Run all tests
npm test

# Run tests in watch mode
npm run test:watch

# Run specific test file
npm test -- tests/unit/core/base-guard.spec.ts

# Generate coverage report
npm run test:coverage
```

### Test Coverage

Target: **85%+ coverage** on all modules

CI runs `npm run test:coverage`, which fails when lines, functions, branches or statements drop below 85% (`vitest.config.ts`). The current figures are printed by that command and are not recorded here.

- **Guards**: unit specs under `tests/unit/core` and `tests/unit/rules`, plus specs next to their source in `src/`.
- **CLI**: routing and exit codes under `tests/unit/cli`.
- **Demo app**: `tests/unit/examples/demo-app.spec.ts` audits `examples/demo-app` and compares the result and the agent fixes with the golden files in `tests/golden/demo-app`.

### Test Structure

```
tests/
├── unit/                    # Unit tests for individual modules
│   └── core/
│       ├── base-guard.spec.ts
│       ├── guard-factory.spec.ts
│       └── orchestrator.spec.ts
├── fixtures/                # Sample projects used by the specs
├── golden/                  # Expected output (demo app, scorecard)
└── fixtures.ts              # Shared test data
```

## 🗂️ Project Structure

The project has two layers that share the unified `AuditIssue` model:
the **guard layer** (`src/core`, `src/rules`, `src/orchestrator`, ...) runs the
default audit (12 modules), and the **scan layer** (`src/scan`) provides OSV, Docker,
dependency resolution and AI advisory scanning.

```
src/
├── index.ts               # Public API exports
├── core/                  # Guard layer: BaseGuard + guards
│   ├── base-guard.ts      # Abstract base class for all guards
│   ├── types.ts           # Shared types (AuditIssue, AuditResult, ...)
│   ├── *-guard.ts         # memory, security, dependency, async, config, docker, compatibility
│   ├── orchestrator.ts    # Runs guards and aggregates results
│   ├── upgrade-orchestrator.ts  # Package upgrade workflow
│   ├── helpers/           # Guard helpers
│   └── performance/       # Cache, images, HTTP probe, render-blocking, optimizer
├── rules/                 # cache, bundle budget, dead code, HTTP/1 advisor
├── orchestrator/          # Unified audit pipeline (audit.ts)
├── guard/engines/         # Schema engines: zod, valibot, arktype, custom
├── config/                # Package upgrade presets (not env presets)
├── env/                   # Environment validation engine (+ platform presets)
├── ai/                    # Secret detector and AI advisor (guard layer)
├── cli/                   # CLI entry (index.ts), audit workflow, formatters
├── renderers/ + shared/   # Output renderers, logger, progress, constants
├── utils/                 # File scanner, schedule validator, manager detector
└── scan/                  # Scan layer
    ├── cli.ts             # resolve / image / runtime commands (strict arg parsing)
    ├── cli/               # resolve workflow and renderers
    ├── bridge.ts          # Merges scan results into the unified audit
    ├── scanners/
    │   ├── dependency/    # OSV client, scanner and engine (--osv)
    │   ├── docker/        # Discovery, rules and engine (--docker)
    │   └── compatibility/ # Version / peer dependency checks
    ├── core/
    │   ├── resolution/    # Dependency graph, conflict resolution, applier
    │   ├── contracts/     # Scanner and engine contracts
    │   ├── context/       # Scan context
    │   ├── findings/      # Issue model and collector
    │   ├── parsers/       # Env file parser
    │   └── runner/        # Audit runner
    ├── ai/                # AI advisor, fallback, secret detector (--ai-advisory)
    ├── guard/             # Env validation rules and engines for the scan layer
    ├── config/ + types/   # Scan configuration and types

tests/
├── unit/                  # All unit tests, mirroring src/ (core, rules, env, cli, ai, scan, ...)
├── validate.spec.ts
└── fixtures.ts            # Shared test data

.github/workflows/
├── ci.yml                 # Build, lint, test, coverage, self-audit, package + security checks
├── audit.yml              # Runs the audit and uploads the report
├── docs.yml               # Verifies and auto-refreshes generated documentation
└── release.yml            # Stages the package on npm (trusted publishing) and creates a GitHub Release on v*.*.* tags

docs/
└── REFERENCE.md           # Generated reference (do not edit by hand)
```

## 🧱 Build, lint and TypeScript

### Build

```bash
npm run build              # TypeScript compilation
npm run type-check         # Strict type checking
```

### Linting

```bash
npm run lint               # Run ESLint
npm run lint -- --fix      # Auto-fix issues
```

### TypeScript Configuration

- **Strict Mode**: All strict checks enabled
- **No Implicit Any**: All types must be explicit
- **Source Maps**: Generated for debugging
- **Declaration Maps**: TypeScript definition mapping

## 🚀 Release process

Releases use npm trusted publishing (OIDC): there is no `NPM_TOKEN` and no local `npm login`. The trusted publisher on npm may only **stage** a version; a human approves it later with 2FA.

1. Bump the version (`package.json`, `package-lock.json`, `docs/REFERENCE.md`, the top entry of `src/webview/content/changelog.ts`) and move the `CHANGELOG.md` entries under the new version, in a pull request. Merge it once CI is green.
2. Push the tag `vX.Y.Z` from the merged `main` (it must equal the `package.json` version, or the workflow stops).
3. Wait for the `Release` run: it checks the tag, runs type-check, docs, build, tests and lint, then runs `npm stage publish --provenance --access public` and creates the GitHub Release.
4. Approve the staged version on npmjs.com, or run `npm stage approve <id>` (needs 2FA). Until then the version is **not** on npm, although the GitHub Release already exists.

A plain `npm publish` from the workflow is refused by design.

### Past publish failures

Before 1.4.1 the workflow ran `npm publish` with a token (`secrets.NPM_TOKEN`). The failed runs, from their job logs (GitHub deletes old logs, the codes are kept here):

| Tag | Run | npm error | What it means |
|---|---|---|---|
| `v1.0.2` | [38263597837](https://github.com/Muraqib-Core/muraqib/actions/runs/38263597837), attempts 1, 4, 5 | `EOTP` | The publish asked for a one-time password, which CI cannot type |
| `v1.0.2` | same run, attempts 2, 3 | `E404` on `PUT` | The registry did not accept the token for this package |
| `v1.2.0` | [42011932640](https://github.com/Muraqib-Core/muraqib/actions/runs/42011932640) | `E404` on `PUT` | Same, although `@muraqib/core` already existed |
| `v1.3.0` | [49335218933](https://github.com/Muraqib-Core/muraqib/actions/runs/49335218933) | `E404` on `PUT` | Same |
| `v1.4.0` | [49596113196](https://github.com/Muraqib-Core/muraqib/actions/runs/49596113196) | `EOTP` | Same as the first row |

npm answers a publish with `E404` when the credentials may not publish the package, so it does not mean the package name is wrong. Why the token lost that right (expired, revoked or changed permissions) is (unverified): the logs do not say. The workflow no longer uses a token.

## 🤝 Contributing
### Code Standards

- **TypeScript**: Strict type safety required
- **Tests**: Minimum 85% coverage required
- **Linting**: Must pass ESLint before commit
- **Commits**: Atomic, descriptive commit messages

### Adding a New Guard

See [Adding a New Guard](guards.md#adding-a-new-guard).

### Commit Message Format

```
<type>(<scope>): <subject>

<body>
```

Example: `fix(secret-guard): ignore placeholder tokens in .env.example`

Types: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`
