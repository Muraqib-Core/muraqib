/** One release shown in the Changelog tab (hand-curated from CHANGELOG.md). */
export interface ChangelogRelease {
  version: string;
  date: string;
  groups: Array<{ title: string; items: string[] }>;
}

/** Newest first. Keep the top entry in sync with `package.json` (a unit test enforces it). */
export const CHANGELOG: readonly ChangelogRelease[] = [
  {
    version: "1.12.0",
    date: "2027-01-02",
    groups: [
      {
        title: "Added",
        items: [
          "`--workspaces` also checks the packages of a monorepo, and reports a cause they share once",
          "The line about packages that were not checked says to use `--workspaces`",
        ],
      },
      {
        title: "Fixed",
        items: [
          "`muraqib resolve` no longer says \"Clean Dependencies\" when the OSV lookup failed: it says why and exits 3",
          "`muraqib resolve` names the packages it could not check, and vulnerable ones it cannot change",
          "`muraqib resolve` works in a split project without vulnerable direct dependencies",
        ],
      },
    ],
  },
  {
    version: "1.11.0",
    date: "2026-12-31",
    groups: [
      {
        title: "Changed",
        items: [
          "A missing `strict` is no longer reported with TypeScript 6 or later, where it is on by default",
          "`noImplicitAny: false` in a referenced tsconfig, such as Vite's `tsconfig.app.json`, is now a warning",
        ],
      },
      {
        title: "Fixed",
        items: [
          "A `fetch` or `axios` call with options on several lines is no longer reported when its chain handles the error",
          "A trailing comma in `.then(use,)` no longer counts as a rejection handler",
        ],
      },
    ],
  },
  {
    version: "1.10.0",
    date: "2026-12-31",
    groups: [
      {
        title: "Security",
        items: [
          "A `git`, `npm` or `docker` in the project's `node_modules/.bin` is not started, and Windows starts programs from `PATH` only",
          "Reports no longer show any part of a password",
        ],
      },
      {
        title: "Changed",
        items: [
          "A hardcoded password of a remote database is now critical",
          "Projects split into apps (`backend/`, `frontend/`) are checked app by app, also by `--osv`",
          "The terminal and HTML reports are redesigned",
        ],
      },
      {
        title: "Added",
        items: [
          "The report names the apps of a split project",
          "The report says when packages of a monorepo were not checked",
        ],
      },
      {
        title: "Fixed",
        items: [
          "Installs on Node 20 again",
          "Import cycles, deprecated APIs and undocumented env variables are checked in every JavaScript and TypeScript file",
          "More credential formats are detected, and correct Docker names such as `PASSWORD_FILE` are no longer reported",
          "More kinds of unusual file no longer stall an audit",
        ],
      },
    ],
  },
  {
    version: "1.9.1",
    date: "2026-12-25",
    groups: [
      {
        title: "Security",
        items: [
          "Nothing is written through a symbolic link that leads outside the audited project: reports, the baseline, git hooks, `resolve` and `muraqib-agent` output",
        ],
      },
      {
        title: "Fixed",
        items: ["A large or unusual file no longer stalls an audit"],
      },
    ],
  },
  {
    version: "1.9.0",
    date: "2026-12-25",
    groups: [
      {
        title: "Security",
        items: [
          "`--osv` checks the lockfile, including indirect and workspace dependencies, at the installed versions",
          "A baseline no longer hides a different secret that masks to the same text",
        ],
      },
      {
        title: "Changed",
        items: [
          "SQL injection, `eval`, shell commands and `$where` built from request input are now errors",
          "A circular import is now a warning, so it no longer fails a run by default",
        ],
      },
      {
        title: "Added",
        items: ["Rules for NoSQL injection, SSRF, open redirect, XSS, weak or plain-text passwords and unsafe session cookies"],
      },
      {
        title: "Fixed",
        items: ["`muraqib resolve` no longer waits forever when there is no terminal"],
      },
    ],
  },
  {
    version: "1.8.0",
    date: "2026-12-23",
    groups: [
      {
        title: "Security",
        items: [
          "An audit no longer loads `typescript` from the audited project, so a planted package can no longer run code during an audit",
          "The GitHub Action installs the CLI outside the workspace, so a planted package or `.npmrc` has no effect",
          "`muraqib-agent fix` no longer writes through symbolic links, and the audit no longer reads a linked file outside the project",
          "A project's `.git/config` can no longer run a program during an audit or `fix` (Git `filter` programs still run in apply mode)",
          "Secret detection reads every text file, and `--ai-fix` replaces literals and comments before anything is sent",
        ],
      },
      {
        title: "Added",
        items: ["`sql-injection-guard` follows functions declared in the same file and ends the message with the call chain"],
      },
      {
        title: "Fixed",
        items: [
          "Fewer false results from the async, secret and config checks, and insecure code that was missed is now reported",
          "`muraqib-agent fix` no longer breaks a file when it moves a secret",
          "The default text report lists each finding once; `--all` adds the severity key",
        ],
      },
    ],
  },
  {
    version: "1.7.1",
    date: "2026-12-22",
    groups: [
      {
        title: "Fixed",
        items: ["The package loads without the optional `arktype` peer, so `import \"@muraqib/core\"` no longer fails when it is not installed"],
      },
    ],
  },
  {
    version: "1.7.0",
    date: "2026-12-22",
    groups: [
      {
        title: "Added",
        items: [
          "Baseline mode for `muraqib audit`: `--update-baseline` records the current findings, `--baseline <file>` then fails only on new ones, and `--prune` drops the ones that no longer occur",
          "Custom guards: run your own `BaseGuard` next to the built-in ones with `customGuards` or `GuardFactory.registerGuard`",
          "`async-guard` reads plain JavaScript (`.js`, `.mjs`, `.cjs`)",
          "`muraqib` and `muraqib-agent` check the Node.js version and exit `2` with a clear message on one the package does not support",
        ],
      },
    ],
  },
  {
    version: "1.6.0",
    date: "2026-12-21",
    groups: [
      {
        title: "Added",
        items: [
          "Official GitHub Action: `uses: Muraqib-Core/muraqib@v1` with `fail-on`, `path`, `environment`, `osv`, `docker` and `report` (scorecard in the job summary); the `exit-code` output passes the CLI exit code through",
          "`--fail-on <critical|error|warning|info>` sets the lowest severity that exits `1` (default `error`); `--fail-on-warning` stays as a synonym",
          "Opt-in SQL injection analysis (`--modules sql-injection-guard`) and `--format sarif` (SARIF 2.1.0)",
          "`muraqib-agent fix` and `run` check every fix with `tsc`, a linter and the tests, and say \"verified\" only when every layer ran",
          "`muraqib ai doctor` checks the AI setup, and Gemini model discovery replaces a fixed model list when a name answers 404",
          "Text report: `--max-lines <n>` and `-q`/`--quiet`; documented example keys and placeholders are no longer reported as secrets",
          "CI runs the full suite and a smoke audit on Windows and macOS",
        ],
      },
      {
        title: "Changed",
        items: [
          "Behavior change: `muraqib` rejects an unknown option or command with exit `2`, so a typo in CI cannot leave a gate off; `--flag=value` works for every option that takes a value",
          "Behavior change: the default text report is a ranked slice (\"Fix first\", grouped by rule, 60 lines); `--all` lists everything",
          "Behavior change: colour is written only to a terminal; `NO_COLOR` always wins",
          "`typescript` is now a runtime dependency, used only by the SQL injection analysis",
        ],
      },
    ],
  },
  {
    version: "1.5.0",
    date: "2026-12-19",
    groups: [
      {
        title: "Added",
        items: [
          "`muraqib-agent fix` / `run` reject a fix that makes the project's own `npm run lint` worse (`--no-lint-gate` turns it off)",
          "`muraqib-agent` adds `engines.node` (derived from Vite or Next.js, with a labelled fallback) and flips `noImplicitAny` to `true` only when `tsc` reports no more errors than before",
          "`--offer-ignore-secret` offers a `muraqib-ignore-secret` comment for likely false positives; suppressions are reported apart from fixes",
          "`--ai-fix` (off by default) asks Gemini for type annotations when `noImplicitAny` adds errors. It sends lines of code, after redaction and with a notice; a patch is kept only if the audit, `tsc` and your tests pass on a copy",
          "A floating promise outside an async function offers `--choose <id>=void`",
          "One Gemini model list for every AI feature (`MURAQIB_AI_MODEL`; `MURAQIB_AGENT_MODEL` stays as an alias); `--ai-advisory` now warns when it has no advice instead of staying silent",
          "Text report: module status (`ran`, `skipped`, `failed`), grouped repeated info findings (`--all` lists them) and a severity key",
          "`e2e/` and seed paths count as test context, and test-context findings alone can lower the score to 80 at most",
          "`MURAQIB_ASCII=1|0` ASCII fallback for emoji and box characters",
        ],
      },
      {
        title: "Fixed",
        items: [
          "`muraqib resolve` could hang forever on Windows and leave `package.json` and the lockfile disagreeing: package-manager commands now kill the whole process tree on timeout or Ctrl+C and restore both files (`MURAQIB_PM_TIMEOUT_MS` sets the timeout)",
          "Package managers start as `.cmd` on Windows (fixes `ENOENT`)",
          "`muraqib audit <path>` says it ignores a positional directory instead of ignoring it silently",
          "The env-docs audit no longer reports Vite's built-in `import.meta.env` values; `engines.node` is derived instead of a fixed `>=18.0.0`",
          "`muraqib-agent --explain` prints its pre-send notice on stderr",
          "Docker IM-03 no longer fires on `nginx-unprivileged` images; a dropped call in a non-async callback gets `void` advice instead of `await`",
        ],
      },
      {
        title: "Changed",
        items: [
          "Plan JSON `summary.byFixClass` has two new keys, `config-engines` and `tsconfig-flag` (`schemaVersion` stays `1.0`)",
          "Pages that said Gemini never sends code now say that holds for `--explain` and `--ai-advisory` only",
        ],
      },
    ],
  },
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
