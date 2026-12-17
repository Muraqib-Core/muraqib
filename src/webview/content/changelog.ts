/** One release shown in the Changelog tab (hand-curated from CHANGELOG.md). */
export interface ChangelogRelease {
  version: string;
  date: string;
  groups: Array<{ title: string; items: string[] }>;
}

/** Newest first. Keep the top entry in sync with `package.json` (a unit test enforces it). */
export const CHANGELOG: readonly ChangelogRelease[] = [
  {
    version: "1.4.3",
    date: "2026-12-17",
    groups: [
      {
        title: "Fixed",
        items: [
          "`--ai-advisory` sends dependency specs that are not plain semver ranges as `[redacted]` (names are kept), and no longer sends the length of an environment variable value",
          "`--ai-advisory` aborts a Gemini request, sending nothing, when a secret survives redaction; it prints a one-line notice on stderr before sending data and resolves `GEMINI_API_KEY` / `GOOGLE_API_KEY` consistently",
          "The secret redactor also removes token-only URLs and npm, GitLab and Slack tokens",
          "Quadratic backtracking in the URL-credentials pattern of the two redactors (`src/ai/safe-metadata.ts`, `src/agent-v2/explain/redact.ts`)",
        ],
      },
      {
        title: "Documentation",
        items: [
          "`docs/limitations.md` states exactly what `--ai-advisory` and `muraqib-agent --explain` send, the secret gate and the residual risk; the README and the Arabic overview match",
        ],
      },
    ],
  },
  {
    version: "1.4.2",
    date: "2026-12-16",
    groups: [
      {
        title: "Fixed",
        items: [
          "Fewer false positives: `__dirname`, `tsconfig.json` on JavaScript projects, empty noop functions, well-known environment variables, floating promises on interface signatures, `uuid`, and callbacks that only forward to a callback",
          "`docker-compose` and `package.json` files that parse to nothing or to a non-object no longer crash the audit",
        ],
      },
      {
        title: "Changed",
        items: [
          "Duplicate packages are reported as info",
          "Import cycles that exist only in types are ignored when the audited project's `typescript` (5.9.3 or 6.0.3), or `@typescript/typescript6` installed next to typescript 7, can be resolved",
        ],
      },
    ],
  },
  {
    version: "1.4.1",
    date: "2026-12-15",
    groups: [
      {
        title: "Added",
        items: [
          "The audit says which source files a module did not analyse (`N .js file(s) not analysed by async-guard, dead-code-guard`; optional `notAnalysed` in the JSON and agent reports, agent `schemaVersion` 1.3)",
          "The release workflow stages the package through npm trusted publishing (no token); the owner approves it on npmjs.com",
        ],
      },
      {
        title: "Changed",
        items: [
          "`require()` is no longer reported as deprecated in CommonJS files, and `.eslintignore` is no longer requested when the project does not use ESLint",
          "1.3.0 was tagged but never published to npm, and 1.4.0 was published by hand",
        ],
      },
    ],
  },
  {
    version: "1.4.0",
    date: "2026-12-15",
    groups: [
      {
        title: "Upgrade notes",
        items: [
          "New default guards `security-patterns-guard` and `react-guard` add warnings to `muraqib audit` output; leave them out with `--skip-modules`",
          "Test files are excluded consistently for non-secret rules, and secrets in tests are scanned as non-production",
          "The agent report `schemaVersion` is now 1.2 (new optional `skipped` field); `muraqib-agent plan` hides info items by default (`--all` shows them)",
        ],
      },
      {
        title: "Added",
        items: [
          "`muraqib-agent run`: audit, verify the fixes on a temporary copy, ask once, apply on a new branch, re-audit and report",
          "`muraqib-agent fix` also repairs `ASYNC_THEN_WITHOUT_CATCH` and adds an exposed `.env` to `.gitignore`; client-side secrets stay manual",
        ],
      },
      {
        title: "Security",
        items: [
          "The fix patch no longer copies a nearby secret, and the explainer no longer sends masked previews such as `sk***678` to Gemini (affects 1.2.0 and 1.3.0)",
        ],
      },
    ],
  },
  {
    version: "1.3.0",
    date: "2026-12-14",
    groups: [
      {
        title: "Upgrade note",
        items: [
          "`muraqib audit` now reports hardcoded secrets and undocumented environment variables by default, and a critical secret exits with code 1. Keep the old behavior with `--skip-modules secret-guard,env-docs-guard`",
        ],
      },
      {
        title: "Added",
        items: [
          "Secret detection: a secret-named key (`apiKey`, `secret`, `accessToken`, ...) assigned a random-looking value of at least 32 characters is reported as a warning",
          "`--skip-modules <list>` for `muraqib audit` and `muraqib agent`",
          "`SecretGuard.forProject` and `EnvDocsGuard`: project-wide secret and environment checks",
        ],
      },
      {
        title: "Changed",
        items: [
          "Test files (`tests/`, `*.test.*`, `*.spec.*`) are scanned for secrets under the non-production rules: weak matches are skipped, strong ones are warnings",
          "`muraqib-agent` leaves Bearer tokens and secrets in test, example and documentation files as manual steps",
          "`.muraqibignore` is read by `muraqib audit` and `muraqib agent`",
        ],
      },
      {
        title: "Fixed",
        items: [
          "`Authorization: \"Bearer <token>\"` is found when a quote, backtick, `)`, `,` or `;` follows the token. A Bearer token needs at least 20 characters",
          "`runGuardAudit()` runs the same guards as `muraqib audit`",
          "`muraqib audit --skip-modules` is no longer routed to the legacy workflow",
        ],
      },
    ],
  },
  {
    version: "1.2.0",
    date: "2026-11-03",
    groups: [
      {
        title: "Added",
        items: [
          "`muraqib-agent`, a separate command: `plan` ranks what to fix first, `fix` proposes fixes proven by re-running the audit on a copy (a patch file, or `--apply` on a new branch after asking), `pr-description` and `eval`",
          "`fix --verify-cmd` also runs your own commands (for example the type-check) on the fixed copy and rejects a fix that breaks them",
          "Optional Gemini explanations with `plan --explain` (free key, secrets redacted, automatic fallback to built-in text)",
        ],
      },
      {
        title: "Removed",
        items: ["The shield-and-eye logo from the documentation web view and the VS Code extension"],
      },
    ],
  },
  {
    version: "1.1.0",
    date: "2026-10-18",
    groups: [
      {
        title: "Added",
        items: [
          "Git hooks: `muraqib hook install` scans staged changes for secrets before each commit",
          "Security scorecard (0-100) and Markdown compliance report via `muraqib audit --report`",
          "Guards for the bundle, env, cache, HTTP optimizer and render-blocking audits, and `SecretGuard`",
          "VS Code extension (Problems panel, report view, status bar counter)",
          "Generated documentation (`npm run docs:generate`) checked in CI",
        ],
      },
      {
        title: "Changed",
        items: [
          "Behaviour change: `loadEnv` no longer lets a `.env` file replace a variable already set in the real environment (pass `override: true` to restore it)",
          "The two secret detectors are merged into one module with more token formats",
        ],
      },
      {
        title: "Fixed",
        items: [
          "Scan layer false positives for `PORT`, `DATABASE_URL`, `AWS_REGION`, `export KEY=` lines and multi-line `.env` values",
          "Compatibility checks compare versions with semver; a malformed `OSV_API_URL` no longer crashes the CLI",
          "An unreadable `.env` file or missing validation engine no longer aborts the whole scan",
          "Dead-code suppression comments apply to their own line; render-blocking detection reads tag attributes",
          "`createEnv` typing and server/client separation, and the `.env` parser's quoting rules",
        ],
      },
    ],
  },
   {
    version: "1.0.3",
    date: "2026-10-13",
    groups: [
      {
        title: "Fixed",
        items: [
          "Preserve build/prod scan policies and scanner failure exit codes",
          "Retain scanner coverage and diagnostics in unified and agent reports",
          "Repair dependency lockfile entries for clean installs",
        ],
      },
      {
        title: "Changed",
        items: [
          "Prepare @muraqib/core for publishing under the beta dist-tag",
        ],
      },
    ],
  },
  {
    version: "1.0.2",
    date: "2026-10-12",
    groups: [
      {
        title: "Fixed",
        items: [
          "`--upgrade` runs inside the target project (`--path`) instead of the process working directory",
          "Remote presets require HTTPS, time out and are schema-validated",
          "Upgrade orchestrator logs through the shared logger",
          "Web view CSP adds `base-uri 'none'` and `form-action 'none'`",
        ],
      },
    ],
  },
  {
    version: "1.0.1",
    date: "2026-10-11",
    groups: [
      {
        title: "Fixed",
        items: [
          "Ship `dist` and `bin` in the npm tarball through an explicit `files` whitelist",
          "Add `repository`, `bugs` and `homepage` metadata to `package.json`",
          "Run build and tests before every publish with a `prepublishOnly` guard",
        ],
      },
      {
        title: "Changed",
        items: [
          "Enable `exactOptionalPropertyTypes` and add `tsconfig.test.json` for type-checking specs",
          "`muraqib audit` is served only by the primary CLI, with the new `-e/--env` and `--engine` flags",
          "`npm run scan` now runs `muraqib audit --osv`",
        ],
      },
      {
        title: "Tests",
        items: ["Add unit tests for `cache-guard`, `manager-detector` and `resolve-workflow`"],
      },
    ],
  },
  {
    version: "1.0.0",
    date: "2026-10-07",
    groups: [
      {
        title: "Added",
        items: [
          "13+ audit modules: memory, security, dependency, async, bundle budget, cache, dead code, image, network and more",
          "Docker Guard, Compatibility Guard, secret detection and an AI advisor",
          "Render-blocking detector, HTML scanner and config guard",
          "CLI with text, JSON, HTML and CSV output, module filtering and `--fail-on-warning`",
          "TypeScript strict configuration, ESLint, Vitest with 85% coverage thresholds and a GitHub Actions pipeline",
        ],
      },
    ],
  },
];
