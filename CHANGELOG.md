# Changelog

All notable changes to Muraqib Core will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **A warning on Node.js below 22.** The `muraqib` and `muraqib-agent` commands print one line on stderr: that Node.js version is past end of life, and muraqib 2.0 will require Node.js 24. Exit codes and stdout do not change. `muraqib hook run` stays silent, and so does the library API.
- CI now also runs on Node.js 24 and 26.

### Fixed

- **Commands shown to people and AI agents name `@muraqib/core`.** In a folder without a local install, a bare `npx muraqib` downloads another package that owns the name `muraqib`. Use `npx -p @muraqib/core muraqib`.
- **`muraqib-agent` no longer says "tsc ok" when `tsc` stopped before checking types**, for example on a removed or deprecated option such as `baseUrl`, or on a syntax error. A solution-style `tsconfig.json` is still not detected by `fix` and `run` (see `docs/limitations.md`). The fix is reported as not type-checked, or left manual; a fix that itself stops the compiler is rejected.
- **An import cycle is no longer hidden when `tsconfig.json` uses an option or value that Muraqib's TypeScript does not know**, such as `"target": "es2026"` from TypeScript 7.

## [1.12.0] - 2027-01-02

Checks the packages of a monorepo with `--workspaces`, and `muraqib resolve` no longer gives a false all-clear. Without the new option, `muraqib audit` has the same findings and exit codes as 1.11.0. A script that runs `resolve` without network access can now fail. See **Fixed**.

### Added

- **`--workspaces` checks the packages of a monorepo.** With a `package.json` at the root, `compatibility-guard`, `config-guard` and `dependency-guard` read only the settings and lock file there. With the option they also check every nested package, declared as a workspace or not, and locate each finding at its own file. `muraqib agent` and `runAuditForAgent({ workspaces: true })` have it too. Without the option, findings and exit codes do not change. Use the same setting in every run that shares a baseline: see `docs/cli.md`.
  - **One cause gives one finding, not one for every package.** A root `.gitignore` or `tsconfig.json` covers the packages without one, and `engines.node` and `scripts.test` are asked of the root only. A loose `strict` or `noImplicitAny` in a shared config is reported once, at that file, also when packages extend it by name (`"extends": "@repo/typescript-config/base.json"`). When a base cannot be read, a missing `strict` is not reported. Duplicates are looked for in a package only when it has its own lock file.
  - **The report says when to use it.** The line about packages that were not checked now ends its list of guards with `(use --workspaces)`. With the option it disappears, except for packages that link outside the project or are a broken link: they are never read, and the line gives that reason. The JSON field `uncheckedPackages` keeps its shape.

### Fixed

- **`muraqib resolve` no longer says "Clean Dependencies" when the OSV lookup failed.** Offline, after a timeout or with a blocked host it printed the all-clear and exited `0`, although nothing was checked. It now says that the dependencies could not be checked and why, and exits `3`, like `audit --osv`. A script that runs `resolve` without network access can now fail.
- **`muraqib resolve` names the packages it could not check.** When OSV answers for only some of them, it lists the others with the reason, still shows the plans, and does not say "clean".
- **`muraqib resolve` no longer says "Clean Dependencies" when it found vulnerable packages it cannot change**, such as indirect ones or those without a fixed version. It says how many there are. The exit code is still `0`.
- **`muraqib resolve` no longer stops with "No package.json found" in a split project without vulnerable direct dependencies.**

## [1.11.0] - 2026-12-31

Fewer false alarms on `fetch` calls and TypeScript 6 projects. A project that passed with 1.10.0 can get new findings. See **Changed** and **Fixed**.

### Changed

- **A missing `strict` is no longer reported with TypeScript 6 or later**, where it is on by default. The version comes from `node_modules`, the lock file or `package.json`. Below 6, or when the version is not known, the warning stays; `strict: false` is always reported.
- **`noImplicitAny: false` in a referenced tsconfig is now reported.** A `tsconfig.json` with only `files: []` and `references` (Vite) hid it in files such as `tsconfig.app.json`. It is a `warning` there, so a run fails on it only with `--fail-on warning`; in `tsconfig.json` itself it is still an `error`. A `tsconfig.json` with its own `compilerOptions` gets the same results as before.

### Fixed

- **A `fetch` or `axios` call with options on several lines is no longer reported when its chain handles the error.** `ASYNC_FLOATING_PROMISE` looked for `.catch()` on the first line only, so `fetch(url, {` ... `}).then(use).catch(log)` was an `error` in `.ts` files. It now follows the chain from the end of the call, and `.then(ok, fail)` counts as handled. A `.catch()` inside the options does not, so such a call can be a new finding.
- **A trailing comma in `.then(use,)` is not a rejection handler.** `ASYNC_THEN_WITHOUT_CATCH` took it, and a comma in a type such as `Record<string, User>`, for a second argument. A project can get new warnings.
- **A test of the JSX scanner no longer fails on slow machines.** It compared two short times, so a pause on the macOS runner could fail it. It now counts the characters the scanner reads. Muraqib itself does not change.

## [1.10.0] - 2026-12-31

Works on projects split into apps (`backend/`, `frontend/`) and installs on Node 20 again. A project that passed with 1.9.1 can now fail. See **Changed**.

### Security

- **A `git`, `npm` or `docker` inside the audited project is not started.** Under `npx` or `npm run`, the project's `node_modules/.bin` is first on `PATH`, so an audit of a hostile project could run its files. Those folders are now skipped on every platform.
- **Windows: `git`, `docker` and `trivy` are now started from `PATH` only.** Windows looks for a program in the current folder first, so a file with one of these names inside an audited project could run instead of the real one. Upgrade, and until then do not audit projects you do not trust on Windows.
- **Reports no longer show any part of a password.** Findings about passwords, connection URLs and other assigned secrets showed the last two characters of the value and its length. They now show `********`, in every report format, the pre-commit hook and new baselines. Findings accepted in an existing baseline stay accepted. An existing baseline file still holds the old text: run `--update-baseline` to replace it. Tokens in a known format still show their first and last characters.

### Changed

- **`muraqib-agent fix` is easier to read.** The report has the logo, titled sections (Fixes, Your decision, Summary) and a blank line between fixes. In a terminal, long lines are wrapped, commands to copy are on their own lines, a repeated "checked:" line is shown once, and the brand colours are used; piped output is not wrapped or coloured.
- **A hardcoded password of a remote database is now `critical`, not `warning`.** A connection URL, or a database configuration object with `host` and `password`, fails the run and blocks the commit when the host is public and the password looks real. Local hosts, private networks, Docker service names, weak passwords and placeholders stay as they were, and so do tests, examples and docs. A project that passed can now fail. Findings accepted in a baseline stay accepted; in CI, `muraqib-ignore-secret` does not silence a `critical` secret (see the steps in `docs/guards.md`).
- **The reports carry Muraqib's identity.** The HTML report is redesigned (logo, a verdict at the top, a severity bar, a "Fix first" list, readable on a phone, printable). The terminal shows the logo, a severity bar and the brand colours, and the text report's box header is replaced by the logo. Findings, counts and exit codes are unchanged.
- **The exit code of a split project can change from 1 to 0.** A project with `backend/` and `frontend/` and no root `package.json` always failed with "this is not a Node.js project", which was often its only error. That false error is gone.
- **A `.env` with secrets inside an app of a split project is reported when git does not ignore it.** `config-guard` looked for untracked env files in the root only, so `backend/.env` was missed. It is an `error` (`CONFIG_EXPOSED_SECRET`), as in the root, so such a project can now fail. An ignored `.env` is still never reported.
- **`--osv` checks every app of a split project.** When the root has no `package.json`, no dependency was checked and the scan looked clean. OSV and the compatibility rules now run in each nested app, so such a project can get new errors, also from the pre-push hook. `muraqib resolve` names the apps to run it in.
- **One clear message when there is no `package.json`.** A folder without any got three findings, one of them the wrong claim "this is not a Node.js project". It now gets one error, `No package.json found`, that says where Muraqib looked and what to do. The exit code is still 1. The message has changed, so a baseline that accepted the old one needs `--update-baseline`.
- **A split project can also get new errors.** `config-guard` now checks the `package.json` and `tsconfig.json` of every app and reports findings at paths such as `frontend/tsconfig.json`. For example, `noImplicitAny: false` in an app fails the run. A `.gitignore` or `tsconfig.json` at the root covers the apps that have none.

### Added

- **The report names the apps of a split project.** When the root has no `package.json`, the text and HTML reports have a line such as `📦 Apps found: backend, frontend`, and the JSON reports have `apps`.
- **The report says when packages of a monorepo were not checked.** With a `package.json` at the root, `config-guard` and `compatibility-guard` read the root one only, and the report did not say so. The summary now has a line such as `ℹ️ 2 packages not checked by compatibility-guard, config-guard: apps/web, packages/api`, and the JSON reports have `uncheckedPackages`. Findings, score and exit code do not change.

### Fixed

- **Installs on Node 20 again.** `chalk` 6 needs Node 22, so `yarn add @muraqib/core` failed on Node 20 although the package supports 20.12. Back on `chalk` 5.
- **The VS Code extension's build tools use `minimatch` 11.0.31.** It was pinned to 11.0.10, so Dependabot could not apply its security update.
- **`audit --upgrade` no longer reports an upgrade it did not do.** It printed `Packages upgraded with rollback support`, but it changed no version. It now says so, and it can no longer start a migration codemod or the audited project's build script.
- **Deprecated API findings name the API.** The message showed the internal regular expression (`/(?<![.\w$])require\s*\(/`) instead of `require()`. Findings accepted in an existing baseline stay accepted.
- **Circular imports, deprecated APIs and undocumented env variables are checked in every JavaScript and TypeScript file.** Only `.ts` and `.js` were read, so `.tsx`, `.jsx`, `.mjs`, `.cjs`, `.mts` and `.cts` files were skipped without a note in the report. An existing project can show new warnings.
- **An import shown as text in JSX is not a dependency.** `<pre>import a from "./a"</pre>` could give a false circular dependency or deprecated API finding.
- **The audit no longer stalls on a file that repeats `import`.** Three import patterns were quadratic: a 200 KB file of repeated `import` words took over 30 seconds, and longer ones did not finish in reasonable time.
- **The audit no longer stalls on more kinds of hostile source file:** repeated block comments or templates that are never closed, unclosed JSX attributes and parameter lists, long runs of `name: type` with no value, and tens of thousands of exported types. A 600 KB file of these took from 10 seconds to over a minute and a half.
- **More credential formats are detected:** Stripe restricted keys, npm, GitLab, SendGrid, Hugging Face, Groq, Shopify, DigitalOcean, Supabase, Linear, PyPI and Azure storage keys, and Slack and Discord webhook URLs. They are also redacted before anything is sent to an AI model. An existing project can show new findings.
- **Request input compiled by `new Function` or Node's `vm` is reported** like `eval` (`SEC_EVAL_INPUT`, error), and `axios({ url })` with a URL from the request is reported as SSRF.
- **`muraqib-agent fix` in a narrow terminal.** Section rules no longer wrap onto a second line, and the `git apply` and `--choose` commands are no longer split, so they can be copied.
- **Hugging Face tokens are detected.** They hold letters only, and the check asked for a digit. GitLab tokens without a digit or ending in `_` are also found, and the published Azure Cosmos DB emulator key and filled-in webhook URLs are not reported.
- **`new Function` in a code generator is not reported** when the source it builds is only named `body` or `params`. `new Script(...)` imported from `vm` and `axios({ "url": ... })` are now read.
- **The audit no longer stalls on a file with thousands of blank lines.** 100,000 blank lines took over 10 seconds, and the time grew with the square of the count.
- **Docker: `PASSWORD_FILE`, `TOKEN_TTL` and public keys are no longer reported as secrets in `ARG` / `ENV`**, and only variable names are judged, not values. Image names keep their tag (`node:latest`, not `node_latest`); an existing baseline still matches.
- Workspace patterns that lead outside the project (`/**`, `../*`) are ignored; they could make Muraqib search the whole disk.
- **`dependency-guard` checks the lock file of every app in a split project.** When the root has no `package.json` (`backend/`, `frontend/`), duplicate packages were never looked for and the report did not say so. They are now reported as `info` at their own file, such as `backend/package-lock.json`; the score and the default exit code do not change.
- A `tsconfig.json` that only points to other configs with `references` (Vite, shadcn) is no longer told that strict mode is disabled when every referenced config turns it on. When one does not, the suggestion names it.
- A PHP project with a `composer.json` beside its `package.json` is no longer told that it has no `test` script.

## [1.9.1] - 2026-12-25

### Security

- **Nothing is written through a symbolic link that leads outside the audited project.** A repository could ship such a link to have `--output`, the HTML report, the baseline, `hook install`/`uninstall`, `resolve` or a `muraqib-agent` `--out`/`--report` overwrite a file elsewhere on the machine. Muraqib now refuses and says which path. A link that stays inside the project, and a path you choose outside it, work as before.

### Fixed

- **A large or unusual file no longer stalls an audit.** Thousands of findings, or thousands of unclosed calls or blocks, took from 20 seconds to minutes; the same files now take a few seconds. Findings are unchanged.

## [1.9.0] - 2026-12-25

Stricter security rules: a project that passed with 1.8.0 can now fail. See **Changed**.

### Security

- **`--osv` now checks the lockfile.** It read only the root `package.json`, so dependencies of workspaces and indirect dependencies were never checked, and a `^` range was checked at its lowest version instead of the installed one. Expect more findings. A version the root `package.json` does not declare is reported against the lockfile and gets no `resolve` plan.
- **A baseline no longer hides a different secret** that masks to the same text. Run `--update-baseline` once to protect the entries of an existing baseline.

### Changed

- **`compatibility-guard` checks every app of a split project.** When the root has no `package.json`, each nested app (`backend`, `apps/web`) is now checked, and its findings are located at its own `package.json`. Such a project can get errors that were hidden before.
- **A circular import (`DEPENDENCY_CIRCULAR`) is now a `warning`, not an `error`.** It no longer fails a run by default; `--fail-on warning` still fails on it.
- **SQL injection, `eval`, shell commands and `$where` built from request input are now `error`, not `warning`** (`SEC_SQL_CONCAT`, `SEC_SQL_INJECTION`, `SEC_EVAL_INPUT`, `SEC_EXEC_INPUT`). A project that passed before can now fail; a baseline or `muraqib-ignore-security` keeps a known finding from blocking.

### Added

- A logo, an eye drawn with code brackets: the VS Code extension icon, the README banner and the favicon of the HTML reports.
- `muraqib audit` in a VS Code terminal prints one line about the VS Code extension until it is installed (text output only, never in CI), and `--help` names it.
- Rules for NoSQL injection, SSRF, open redirect, XSS and MD5/SHA-1 password hashes in `security-patterns-guard`.
- **`security-patterns-guard` reports passwords handled as plain text (`SEC_PLAINTEXT_PASSWORD`) and unsafe `express-session` cookie settings (`SEC_SESSION_COOKIE`)**, both as a `warning`. The request rules also cover: a `$where` built from a function parameter, a whole `req.body` / `req.query` as a MongoDB filter, a server request to a URL built by appending to request input, template auto-escaping turned off (`SEC_XSS`), and MD5 / SHA-1 of a password through a separate `.update()`, `md5()` or `sha1()`.

### Fixed

- `muraqib resolve` without a terminal (CI, scripts) lists the candidate upgrades and exits instead of waiting at the prompt forever.
- A mistyped `--modules`, `--skip-modules` or `--format` value is a usage error (exit 2), and so is a filter that leaves no module to run. Before, the run passed with nothing checked, or printed text. `-o` creates the folder it writes to.
- A `package.json` that is not valid JSON no longer crashes `docker-guard`, very deeply nested JSX no longer overflows the stack, and a named pipe among the sources is skipped instead of waited on.
- `image-guard` reports paths relative to the audited project, not to the current directory. A baseline entry for an image recorded from another directory needs `--update-baseline` once.
- `--osv` in a workspace member reads the root lockfile instead of guessing from the declared ranges; without a lockfile, the root also checks the members' declarations.
- Circular imports through `tsconfig.json` `paths` are found.
- Compose files with a suffix (`docker-compose.prod.yml`, `compose-dev.yaml`) are checked.
- `FROM builder-${DEVICE}` is read as a stage reference, and Docker findings are no longer counted twice with the scan layer.
- Decorated classes and default-exported declarations are no longer reported as unused exports.
- Tracked env files that only hold `op://` or `$NAME` references are informational, and app store screenshots are not reported as large images.
- **`muraqib-agent fix` no longer writes `engines.node >=18.0.0` as a default.** The range is derived from version files, Dockerfiles, CI configuration and dependencies; with no reliable source, or sources that disagree, the item is left to you. The audit's suggestion follows the same sources.
- **`muraqib-agent fix` leaves passwords in seed and reset scripts that load no `.env` file.** Variables for a bare `password` are named after its user or object (`ADMIN_PASSWORD`), and a project with no visible `.env` loader gets a warning.
- **A fix judged only by the re-audit now says so** (`accepted, re-audit only`). A secret fix in propose mode no longer reports `tests ok`: the tests never ran with it.
- The OSV scan reads the installed version from `pnpm-lock.yaml`, `package-lock.json` or `yarn.lock` instead of taking the lowest version `package.json` allows.
- Lock files are read more completely: pnpm 11 multi-document files, git and URL entries, `npm:` aliases (OSV is asked about the real package), workspace members, and `resolve` no longer rejects a locked version as stale.
- HTML and CSV reports list the findings; before, they held the counts only, and HTML coloured every module as having issues.
- A tracked symlink to a git-ignored `.env` is no longer reported as a committed secret.
- A monorepo whose workspaces have their own `tsconfig.json` is no longer told to add one at the root.
- `env-docs-guard` also reads templates beside `.env.example`, such as `.env.appStore.example`.
- Dead-code findings carry a file and line, so SARIF consumers can place them.
- Translated sentences, message keys such as `label.password`, `replace-me` values and `MOCK_`/`FAKE_`/`DUMMY_` stand-ins are no longer reported as secrets.
- Without a lockfile entry or `node_modules`, an OSV finding says that the version is only assumed.
- `muraqib-agent` leaves a secret manual when the code compares it (a password hash, a key checked with `===`); moving it would change behaviour without an error.
- `node-fetch` is no longer called deprecated.

## [1.8.0] - 2026-12-23

### Security

- An audit no longer loads `typescript` from the audited project, so a planted package can no longer run code during `muraqib audit` or `muraqib-agent plan`.
- The GitHub Action installs the CLI outside the workspace from the public npm registry; a planted package or `.npmrc` has no effect.
- Secret detection reads every text file (JSON, YAML, `public/`, generated and long-line files) and typed declarations. With `CI` set, a suppressed critical secret still fails; `--no-ignore` disables suppression.
- `--ai-fix` replaces the contents of literals and comments before anything is sent. `fix` and `run` no longer pass credential variables to the project's commands.
- The workflow runner probes no URL unless one is given, no longer writes the project's `.env` into its own environment, and `npm --version` no longer runs from inside the project.
- **`muraqib-agent fix` no longer writes through symbolic links.** The temporary project copy used to keep symlinks pointing at the original files, so even propose mode (without `--apply`) could change them. The copy now recreates links that stay inside the project as relative links and leaves out the others, and no fix reads or edits a path that goes through a symlink: the finding is left to you, with the reason.
- **The audit no longer reads a symlinked file that leads outside the project.** It is counted in the skipped files (`outsideProject`, "link to a file outside the project"). Links that stay inside the project are still scanned.
- A project's `.git/config` can no longer run a program during an audit or `fix` through `core.fsmonitor`, hooks, external diff, textconv or signature checking. Git `filter` programs still run in apply mode (needed for Git LFS).
- File names and messages from the audited project are printed with control characters escaped, so a crafted name cannot inject GitHub Actions commands or terminal sequences. JSON and SARIF keep the raw values.
- `generateAdvisory` sends nothing when the prompt still looks like it holds a secret.
- The extension release requires the tagged commit to be in `main`, and the Open VSX token is visible to its publish step only.
- A project whose root folder is itself a symlink is now scanned; before, the audit found no source files in it.

### Added

- **`sql-injection-guard` follows functions of the same file.** A call to a function declared in the file (declarations, arrow functions in a `const`, exported functions, class methods through `this`, instances, fields and constructor parameter properties, static and inherited methods, object literal methods) is followed through a summary: the SQL calls each parameter reaches, the parameters it checks before returning normally (`assertColumn(col)` that throws, `if (!isColumn(col)) return;`), and what it returns. A controller that passes request input to a repository method of the same file is now reported at the repository's SQL call, and the message ends with the call chain (`; call chain: \`lookup()\` (line 6) -> \`UserRepository.findByName()\` (line 5)`), never the query. The documented `assertColumn` false positive is gone, and a function that returns a number or an allow-listed value no longer makes its result count as request input. Recursion is summarised to a fixed point (3 rounds at most); summaries have their own step budget, a depth limit of 20 and follow 8 parameters, and a file that reaches a limit is counted in the module message. BenchProctor development split unchanged (95 TP, 0 FP, 4 FN, 99 TN); held-out cases not rescored. Audit time on this repository about the same (1.41-1.48 s vs 1.38-1.44 s). Imports across files are not followed yet. See `docs/sql-injection.md`.

### Fixed

- **No async rule advises `async`/`await` inside a callback that is not async**, and a dropped `fetch(...).then(...)` is reported once (`ASYNC_THEN_WITHOUT_CATCH`, with the severity the floating-promise finding had).
- **`muraqib-agent fix` no longer proposes a `.catch()` the project's `no-console` rule rejects.** It uses `console.warn` where only that is allowed, and otherwise says why the chain is left to you.
- **A self-declared dummy key in a test or fixture file** (`sk-test-` followed by a short repeated pattern) is no longer a secret. Source files are unchanged.
- **The default text report lists each finding once**, and prints the severity key only with `--all`.
- **`--ai-advisory` always says why there is no advice**, and the advice now appears in the text, Markdown, HTML and interactive output, not only in JSON.
- **Windows:** `resolve` runs package managers by their full path (a `npm.cmd` in the audited project is no longer picked up), keeps the byte order mark and CRLF of `package.json`, and more output falls back to ASCII. CI now runs `resolve` with a real npm; this has not yet run on Windows.
- **`muraqib-agent fix` no longer breaks a file when it moves a secret.** A literal that is a type (`type` or `interface`), an enum member, asserted `as const` or a JSX attribute value was replaced with `process.env.NAME`, which does not compile; without the `tsc` check the fix was accepted. It is now left manual with the reason.
- **`security-patterns-guard` reports insecure code it used to miss**: request input given to a `let` after its declaration or through an expression over several lines; `exec` under a renamed import; a shell run with `spawn("sh", ["-c", ...])` or `execFile`; SQL that starts with a comment or `(`, holds braces inside `${}`, or uses a capitalised name that holds request input; `rejectUnauthorized: false` after a ternary in a sibling property; a quoted `"secret"` key and a weak `process.env.*_SECRET` fallback. These are warnings, so a project can show new ones.
- **`react-guard` reports an async effect on a hook with a type argument** (`useEffect<void>(async ...)`).
- **`request(...)` and `query(...)` are no longer reported as floating promises by name alone.** A bare call is an error only with evidence that it returns a promise (an `async` declaration in the file or a relative import, or an `await`/`.then` on the same name). A promise-returning SDK function with neither is now missed. `fetch` and `axios` are still reported.
- **Dropped calls that share their line with other code are reported** (`function bad(): void { save(); fetch(url); }`). `muraqib-agent fix` skips such lines instead of editing the wrong call.
- **Fewer `ASYNC_CALLBACK_HELL` false positives** on lines that only pass or defer a callback.
- **A local database URL with a default password, a SQLite `file:` path, or an unfilled `YOUR_..._HERE` URL is no longer a secret.** A sample word in a tracked `.env` under an examples, fixtures, tests or docs folder is no longer an exposed secret.
- **`.eslintignore` is no longer requested from any project.**

### Changed

- **`hook install` warns when the hook will not find `muraqib`**, and the skip message at commit time says that nothing was checked. The hook still does not block. Run `hook install` again to get the new message.

## [1.7.1] - 2026-12-22

### Fixed

- **The package and the VS Code extension load without `arktype`.** `arktype` is an optional peer, but the public `ArktypeEngine` imported it at load time, so `import "@muraqib/core"` failed without it and every audit in the extension ended with `Cannot find module 'arktype'`.
## [1.7.0] - 2026-12-22

### Upgrade notes

- **Plain JavaScript can show new warnings.** `async-guard` now reads `.js`, `.mjs` and `.cjs`. They are warnings, so they change the exit code only with `--fail-on warning` (or `--fail-on info`).
- **An unsupported Node.js now exits `2`** with a message, before anything else loads.

### Added

- **`muraqib` and `muraqib-agent` check the running Node.js against the installed package's own `engines.node`.** On a version outside it (for example Node 18), the command prints the required range and the running version and exits `2`, instead of failing with a syntax or module error from the compiled code. The check is `bin/node-guard.js`, plain JavaScript that reads the package's `package.json` before anything else loads; a range it cannot read (`^`, `~`, `x`, hyphen) or a missing file never blocks. See `docs/cli.md`.
- **`async-guard` now reads plain JavaScript (`.js`, `.mjs`, `.cjs`).** `ASYNC_UNHANDLED_PROMISE`, `ASYNC_MISSING_AWAIT`, `ASYNC_FLOATING_PROMISE` and `ASYNC_THEN_WITHOUT_CATCH` run on them; an `error` rule is reported as a `warning` there. `ASYNC_CALLBACK_HELL` stays on TypeScript (it flagged a ternary in axios). `.then()` chains of Cypress (`cy.`) and Protractor (`browser.`) commands are not reported. Checked on axios, express, fastify, mocha, request, chalk and the Cypress kitchen-sink app: 3 findings, all real. The not-analysed notice no longer names `async-guard` for those files, only `dead-code-guard`; `async-guard` shows `ASYNC_CALLBACK_HELL` under rules not applied. `react-guard` still reads `.tsx` and `.jsx` only.
- **Custom guards: `OrchestratorConfig.customGuards` and `GuardFactory.registerGuard`.** An outside program can run its own `BaseGuard` next to the built-in guards by passing an instance, or a function that receives the run's `AuditContext`. Custom guards are appended after the built-in ones and go through the same `moduleFilter` / `skipModules`, timing and error containment; registrations belong to one factory, with no global registry. New type export `GuardProvider`. Three decision records under `docs/decisions/`. See `docs/guards.md`.
- **Baseline mode: `--baseline <file>`, `--update-baseline` and `--prune`** for `muraqib audit`. `--update-baseline` records the current findings in `.muraqib-baseline.json` (or the file named by `--baseline`) and exits `0`; `--baseline <file>` hides the findings that file accepts, so only new findings fail the run; `--prune` (with `--baseline`) removes from the file the accepted findings that no longer occur, adds nothing, and cannot be combined with `--update-baseline` (exit `2`). A finding is identified by module, rule code, project-relative file and message, never by its line number, so moving code does not make a known finding new; identical findings share an entry with a count. The scan layer (`--osv`, `--docker`, `--ai-advisory`) is covered too: after the accepted findings are hidden its blocking policy is applied again to what is left (`build`: critical and high, `prod`: also medium), so a run whose only blocking findings were accepted exits `0`. A scanner failure (exit `3`) is never hidden. The report shows how many findings the baseline hid and how many no longer occur (`baselined` in JSON, present whenever a baseline option is used); `--format sarif` writes `baselineState: "new"` on the remaining results and `properties.baseline` on the run. A missing or invalid baseline file is an error, and the flags exit `2` on commands other than `audit`. See `docs/cli.md`.

## [1.6.0] - 2026-12-21

### Added

- **Official GitHub Action** (`action.yml` at the repository root, composite): `uses: Muraqib-Core/muraqib@v1`. Inputs `path`, `fail-on`, `environment`, `osv`, `docker`, `report` (scorecard in the job summary), `version` and `node-version`; output `exit-code` (`0`/`1`/`2`/`3`, passed through unchanged). Inputs reach the script only through `env`, are validated before anything runs, and the package version defaults to the one that ships with the action; install scripts are disabled. The `ci.yml` job `action-smoke` runs the action on this repository (and checks that it fails on a project with blocking findings), and the release workflow moves the floating `v1` tag after a stable release. See `docs/ci.md`.
- **`--fail-on <critical|error|warning|info>`**: exit `1` on any finding at or above the level (order `critical` > `error` > `warning` > `info`). The default `error` is the previous behavior exactly. Accepts `--fail-on x` and `--fail-on=x`; an invalid value exits `2` and lists the valid ones (with a "Did you mean" hint). `--fail-on-warning` stays as a synonym of `--fail-on warning`; with both, the stricter level wins. Exit `3` (scanner failure) still takes precedence and scan flags (`hasBlockingIssues`, `exitCode` 1) still fail. Also: `failOn` in the agent options and the `muraqib_audit` tool schema (`failOnWarning` kept), the `muraqib.failOn` extension setting, and `auditExitCode(results, failOn)` (a boolean second argument still means `failOnWarning`). Use `warning` for clean projects and `critical` for legacy ones, tightening step by step; `info` is accepted but not recommended as a gate. An invalid `failOn` in the agent tool returns `{ ok: false, error }`, and `--fail-on` next to workflow-runner flags exits `2`. The pre-commit/pre-push hooks are unchanged.
- **Opt-in SQL injection analysis** (`--modules sql-injection-guard`, code `SEC_SQL_INJECTION`, severity `warning`): parses JavaScript and TypeScript and follows request input through variables, branches, loops and arrays inside one function until it becomes SQL text. It knows bound parameters, allow-lists, number conversions and SQL quoting. A default audit does not run it, and `SEC_SQL_CONCAT` is unchanged. See `docs/sql-injection.md`.
- `--format sarif`: SARIF 2.1.0 output. The SQL rules carry CWE-89.
- **Verification layers in `muraqib-agent fix`, `run` and `pr-description`.** `tsc --noEmit` runs before and after every fix (not only the `noImplicitAny` flip); without a `lint` script the local ESLint or Biome runs on the changed files, and a fix that adds lint problems (for example `console.error` under `no-console`) is rejected; `npm test` runs once before and once after the kept fixes (failing tests reject the batch in propose mode and make `fix --apply` exit `1`). New flags `--no-tsc-gate` and `--no-test-gate`; `--verify-timeout` also limits the test run (default 300 s). `plan --json` gains an optional `verification` object (`schemaVersion` stays `1.0`).
- **`muraqib ai doctor`** checks the AI setup (key, `@google/genai`, network, usable models, one test call) with PASS/FAIL per step; exit `0` ok, `1` failed check, `2` usage. **Model discovery:** when the built-in Gemini names answer 404, Muraqib asks the key's `models.list`, picks the best `generateContent` model and caches the choice for 24 h (`ai-model.json`, never the key). A model named with `MURAQIB_AI_MODEL` is still the only one asked. Opt-in nightly workflow `.github/workflows/ai-smoke.yml` (needs the `GEMINI_API_KEY` secret). No run with a real key has been made.
- **Text report:** `--max-lines <n>` (line budget, default 60, minimum 10) and `-q`/`--quiet` (critical and error only, then one summary line). `--all` cannot be combined with `--max-lines`. Golden test for the demo-app text report.
- **False-positive registry** (`src/utils/known-example-values.ts`): documented example keys (AWS, Stripe docs, GitHub docs, jwt.io) and obvious placeholders (`...EXAMPLE`, `xxxx`, `your-key-here`) are not reported by `secret-guard`; a real-format key that is not a known example still is. `npm run precision` / `validation/precision.mjs` print precision per rule from hand-labelled findings, with a committed baseline that fails when a guarded rule gets worse.
- **CI:** a `cross-platform` job runs the full suite and a smoke audit on Windows and macOS (Node 22 only: on Node 20.12.0 npm misses the rolldown native binding on both, so the Linux job covers 20.12.0). New page `docs/windows.md`.

- **Behavior change: the agent says "verified" only when audit, tsc, lint and tests all ran and passed.** Otherwise a fix is "accepted", with `checked:` and `not checked:` lines; `run` prints "Accepted fixes" (was "Verified fixes") and the PR text lists the layers that really ran.
- **Behavior change: the default text report is a ranked slice.** It opens with a "Fix first" block (top 5 rules), lists findings grouped by rule with counts and the first 3 locations, stays within 60 lines before its footer, and lists only skipped or failed modules. `--all` lists everything. A circular import is listed once as the cycle in the text report only; JSON, HTML, CSV, SARIF and Markdown are unchanged.
- **Behavior change: colour escape codes are written only to a terminal.** Piped or redirected output, CI logs included, is plain unless `FORCE_COLOR=1`; `NO_COLOR` always wins.
- `DEPENDENCY_DEPRECATED_API`: `querystring` is now `info`; `require()` in TypeScript compiled to CommonJS and `fs.exists` on non-`fs` objects are no longer reported. `sample/` and a top-level `integration/` folder count as non-production paths; `.env.example-e2e` is a template; `env-docs-guard` judges a variable against the `.env.example` of the app that reads it.
- `typescript` `^6.0.3` is now a runtime dependency (about 24 MB installed), used only by `sql-injection-guard`. Side effect: in a project without its own `typescript`, npm usually places this copy where the type-only filter of `DEPENDENCY_CIRCULAR` finds it, so cycles that exist only in types may no longer be reported there.

### Fixed

- A dropped promise inside a non-async callback (a `useEffect` body, an event handler) in `.tsx`, `.jsx`, `.mts` and `.cts` files gets the `void call()` / `.catch(handleError)` advice, as `.ts` already did, instead of "Use async/await". The floating-promise fixer no longer offers `async` inside a React hook callback. A bare call of a local or imported async function in such a callback is still not reported in `.tsx`/`.jsx` (documented limit).
- Paths in image, bundle-budget and Docker findings use `/` on every OS; project JSON with a UTF-8 BOM parses; `muraqib hook` and the standalone scan CLI use the ASCII fallback on a piped Windows console; the "run as main script" check compares real paths.
- `muraqib-agent --explain` had no 404 fallback; it now uses the same model discovery as `--ai-advisory` and `--ai-fix`.
- `ASYNC_FLOATING_PROMISE` ignores a locally declared `request`/`query`/`fetch`; `ASYNC_CALLBACK_HELL` ignores an arrow that takes the callback as its own parameter; `UNREACHABLE_CODE` no longer reads a type member named `return` as a jump.
- A folder without `package.json` now reports "No package.json found in <path>: this is not a Node.js project", with a hint to use `-p <path>`, instead of the generic missing-config message.

- **Behavior change: `muraqib` now rejects an unknown option or command with exit `2`.** Before, `muraqib audit --fail-on-warnning` (a typo), `muraqib audit --bogus-flag` and `muraqib bogus` ran a full audit and ignored the unknown word, so a CI step with a typo exited `0` with the gate off. They now print `Unknown argument: <option>` or `Unknown command: <word>` (with `Did you mean ...?` when it looks like a typo) and `Run 'muraqib --help' for usage.` on stderr, run no audit and exit `2`, the code `muraqib-agent` already uses for a usage error. This covers the guard audit, the workflow flags (`--silent`, `--url`, `--skip-*`, ...) and the scan-layer commands (`resolve`, `image`, `runtime`). **A script that passed a wrong option and passed by mistake will now fail with exit `2`**; fix the option (nothing else about a correct command changes). `--help`/`-h` and `--version` are unchanged; an empty argument (an unset shell variable) and a positional directory (the existing `Ignoring '<path>'` warning) are still accepted.
- `--flag=value` now works for every option that takes a value (`--format=json`, `--project=./app`, `--url=http://...`); it used to be ignored without a message.

## [1.5.0] - 2026-12-19

### Added

- `muraqib-agent fix` and `run` run the project's own `npm run lint` (when `package.json` has a `lint` script) on the copy before and after every fix, `--ai-fix` patches included, and reject a fix that makes lint worse. `--no-lint-gate` turns it off.
- A floating promise outside an async function offers `--choose <id>=void` (`void call()`) next to `async` and `catch`; it warns that a rejection stays unhandled.
- `muraqib-agent fix` and `run` add `engines.node` to a `package.json` that has no `engines.node` (`CONFIG_MISSING_CONFIG`), by a text edit that keeps indentation, CRLF and the order of the other keys. The range comes from the dependencies (Vite, Next.js); with none of them it is a fixed `>=18.0.0` and the plan labels it a fallback.
- `muraqib-agent` flips `"noImplicitAny": false` to `true` in `tsconfig.json` only when the project's own `tsc --noEmit` reports no more errors than before; otherwise the step stays manual with `enabling noImplicitAny adds N errors`. `strict` is never changed. The compiler check reuses the `--verify-cmd` machinery (`CommandChecker.countErrors`).
- `--offer-ignore-secret` (`fix`, `run`): offers a `muraqib-ignore-secret` comment, with a `[y/N]` for each, only for findings the plan calls a likely false positive. `--yes` never answers it. Suppressions are reported apart from fixes (`N findings suppressed with muraqib-ignore-secret (not fixed)`) and the before/after line says how much of a drop came from them.
- `muraqib-agent fix --ai-fix` and `run --ai-fix` (off by default): when turning on `noImplicitAny` adds compiler errors, asks Gemini for minimal type annotations at those places (at most 10). **This is the first feature that sends lines of source code to Gemini**: the error line with 3 lines of context, the compiler message and the file path, after redaction, and nothing is sent if a secret survives it. The stderr notice says what is sent and that on the Gemini free tier Google may use submitted data to improve its products. A patch is kept only if the audit stays clean, `tsc` reports no more errors than before and the project's tests (`npm test`, or `--verify-cmd`) pass on a copy; an edit that adds `any`, `as any`, `@ts-ignore`, `@ts-expect-error` or `eslint-disable` is refused. `--ai-fix --dry-run` prints the exact request and sends nothing. If the step could not run (no key, no test command, every model answered 404) the command exits `1` and says so.
- `muraqib-agent` adds `"noImplicitAny": true` to a `tsconfig.json` that only has `"strict": false` and does not write `noImplicitAny`, under the same rule (kept only if `tsc` errors do not rise; with `--ai-fix`, annotations may be proposed). `strict` itself is still never changed and its finding stays; the fix claims to resolve nothing.
- A model that answers HTTP 404 now says how to set `MURAQIB_AGENT_MODEL` (bash and PowerShell); `--ai-fix` tries `gemini-flash-latest` and `gemini-3.5-flash` after the default unless `MURAQIB_AGENT_MODEL` is set (those two names were not checked against the live service). `--explain` is unchanged.
- A built-in evaluation project, `backend-config`, shaped like a real backend (68 planted problems in 8 projects), and a test that runs the fixers twice and requires the second run to change nothing.

- **One Gemini model list for every AI feature** (`src/ai/model-config.ts`: `resolveModel()`, `modelCandidates()`, `withModelFallback()`). `MURAQIB_AI_MODEL` is the main variable; `MURAQIB_AGENT_MODEL` stays as an alias. `audit --ai-advisory` used to hard-code its own model names and, when the model answered HTTP 404, returned no advice and printed nothing. It now tries the same fallback list as `--ai-fix` (the fallback names are unverified guesses) and prints a warning (`warnAdvisoryFailure()`) naming the model and `MURAQIB_AI_MODEL` when it still has no advice. The pre-send notice already existed on that path (`noticeBeforeAiSend`); the JSON-flow `generateAdvisory` now prints it too.
- **Test context** now includes `e2e/`, seed folders (`seed/`, `seeds/`, `seeders/`) and seed scripts (`seed.ts`, `db.seed.ts`), `*.e2e.*` and `*.e2e-spec.*` files (`isNonProductionPath`): the secret scanner reports a known-format secret there as a warning tagged `non-production` instead of critical, and skips weak matches.
- **Score:** findings in test context together can lower the score to 80 at most (`TEST_CONTEXT_SCORE_FLOOR`) and never trigger the critical cap of 59; the Markdown report marks them and says when the limit applied.
- **Docker:** IM-03 (container runs as root) no longer fires on `nginx-unprivileged` images, and its advice for `nginx` and `httpd` images is about those images (`nginxinc/nginx-unprivileged`, a high port, `USER nginx` / `daemon`) instead of the generic text.
- **Text report, module status:** each module line now says `ran`, `skipped` or `failed` with a detail (`ran dead-code-guard (12 findings: 12 info)`, `skipped render-blocking-guard (No index.html found ...)`, `failed x (guard crashed: ...)`), and the summary counts them (`Modules: 12 ran, 0 skipped, 1 failed`). It replaces the raw result status (`ok`/`issues`/`warning`/`error`), which described findings, not the run (a module with only info items said `warning`). A module left out with `--modules` / `--skip-modules` is not listed. `src/cli/module-status.ts`.
- **Text report, info flood:** repeated info findings of one kind are grouped: the first 3 per module are listed and the rest counted in one line. `--all` lists them all. JSON, HTML, CSV and Markdown are not shortened.
- **Text report, severity key:** a short key prints in the summary (critical −25 and capped at 59, error/high −10, warning/medium −4, low −1, info 0) from the scorecard's own numbers; the Markdown report's Method section states how guard severities map to score severities.
- **Config audit:** the `engines.node` suggestion uses `suggestNodeEngines(projectRoot)` (`{ range, derived, source }`, same derivation as `muraqib-agent fix`) instead of a fixed `>=18.0.0`, names the dependency it came from, and says "NOT derived" when it is only the default.
- **Async advice:** in a `.ts` file, a call dropped inside a callback that is not async (a `useEffect` body) now gets `void fetchUsers()` / `.catch(...)` advice instead of the general "use async/await", where `await` would be a syntax error. Issues carry a per-finding `recommendation` (`GuardFinding.recommendation`); the agent explanation and the AI fallback mention the void style too.
- `muraqib resolve` (and the other places that start a package manager) launch `npm`/`yarn`/`pnpm`/`npx` as `.cmd` through `managerCommand()` on Windows, which fixes `ENOENT`. Not tested on a real Windows machine.
- `MURAQIB_ASCII=1|0`: an ASCII fallback for emoji and box characters, on automatically for piped output on Windows. Machine-readable output is never changed.

### Changed

- **Docs:** pages that said Gemini "never edits code" or "never sends file contents" now say that this holds for `--explain` and `--ai-advisory` only; `--ai-fix` sends code snippets and proposes edits (always verified, never applied without the usual confirmation).
- **Plan JSON:** `summary.byFixClass` has two new keys, `config-engines` and `tsconfig-flag` (`schemaVersion` stays `1.0`; a consumer that expects exactly the old five keys must accept them). A fix that removes nothing but is not a plan class, `secret-ignore`, appears only on fixes made with `--offer-ignore-secret`.

### Fixed

- **`muraqib resolve` could hang forever on Windows and leave `package.json` and the lockfile disagreeing.** The install ran through `execFileSync` with `shell: true`; on Windows a timeout kills `cmd.exe` but not the `npm` process under it, and the call kept waiting on the pipes, so it never reached the rollback. Package-manager commands now run through `runManager` (`src/utils/run-manager.ts`): asynchronous, `windowsHide`, and on timeout or cancel the whole process tree is killed (`taskkill /pid <pid> /T /F` on Windows, the process group on POSIX), the pipes are destroyed and the call settles. The default timeout is still 5 minutes; `MURAQIB_PM_TIMEOUT_MS` overrides it. This path is covered by tests with real POSIX processes and a fake Windows child; it has not been run on real Windows.
- `resolve` prints "This can take several minutes; press Ctrl+C to cancel" before the install and a "still running" line every 15 seconds. Ctrl+C or SIGTERM during the install or the verification kills the child tree, restores `package.json` and the lockfile from the snapshot and exits `130` / `143`; a failed apply exits `1`. After any failure, timeout or cancel the two files equal the snapshot.
- The verification step of `resolve` (`tsc`, tests) and the upgrade orchestrator's migrations and builds use the same runner; `muraqib-agent`'s command check shares its tree-kill.
- `muraqib audit <path>` no longer ignores a positional directory silently: it prints `Ignoring '<path>'; use -p <path> to choose the project` on stderr and audits the project chosen with `-p` (or the current folder). It is not taken as the project root, so no existing flag changes meaning.
- The env-docs audit and `muraqib-agent fix` no longer report or write `PROD=`, `DEV=`, `MODE=`, `BASE_URL=` or `SSR=` for Vite's built-in `import.meta.env` values (a `process.env.MODE` is still the project's own variable).
- `engines.node` is no longer a fixed `>=18.0.0`: it is derived from the dependencies (Vite, Next.js) and a fallback is labelled as one.
- `muraqib-agent --explain` now prints a one-line notice on stderr, naming what it sends (finding id, severity, fix class, file path, line, title and redacted detail), before its Gemini request. Before, only `--ai-advisory` printed a notice, although 1.4.3 said the first AI call of a run did. The notice is printed once, and only when a request is made. Stdout, JSON output and exit codes are unchanged.

## [1.4.3] - 2026-12-17

### Fixed

- `--ai-advisory` sends a dependency spec that is not a plain semver range (a URL with credentials, a git ref, a path) as `[redacted]`; dependency names and plain ranges are still sent.
- `--ai-advisory` aborts a Gemini request, sending nothing, when a secret survives redaction, and prints one line on stderr. This applies to both requests it makes. The audit result and exit code are unchanged. Before, only `muraqib-agent --explain` had this gate.
- The environment-variable request of `--ai-advisory` no longer sends the length of a value.
- `--ai-advisory` resolves `GEMINI_API_KEY` and `GOOGLE_API_KEY` the same way `resolveApiKey` does, and says so on stderr when no key is found instead of skipping silently.
- The first AI call of a run prints a one-line notice on stderr before any data is sent.
- `redactSecretsInText` also removes token-only URL user-info (`https://<token>@host`), npm (`npm_`), GitLab (`glpat-`) and Slack (`xox`) tokens.
- Quadratic backtracking in the URL-credentials pattern of two redactors, `src/ai/safe-metadata.ts` and `src/agent-v2/explain/redact.ts`: the URL scheme is now limited to 32 characters. Redaction of normal input is unchanged.

### Documentation

- `docs/limitations.md` has a "What is sent to Gemini" section: what each AI flag sends and does not send (`--ai-advisory` sends no file paths; `muraqib-agent --explain` sends the file path and line number of each finding, no code snippets), which gate applies, and the residual risk (regex-based redaction can miss an unknown secret format; finding text and dependency names can reveal project structure; Google's free tier may use submitted content).
- `README.md` and `docs/README.ar.md` state the same, and the Arabic overview gains a privacy section.

## [1.4.2] - 2026-12-16

### Fixed

- The install command in the README, the install page and the banner images now works: `npx -p @muraqib/core muraqib ...`. CI gets an `install-smoke` job that packs the package, installs the tarball and runs the CLI.
- False positives: `__dirname` is reported only in ES modules that do not declare it; `tsconfig.json` is no longer requested in projects without TypeScript sources; intentionally empty noop functions are not dead code; well-known OS and tool environment variables count as documented (`env-docs`); a declaration or interface signature is not a floating promise; `uuid` is no longer listed as a deprecated package; inline imports that are all types are ignored when detecting circular dependencies.
- Crashes: a `docker-compose` file that is empty is treated as having no services, and a `package.json` that parses to something other than an object no longer throws.
- The `jsx-text` scan bounds the work it spends on opening tags that are not JSX.
- `ASYNC_CALLBACK_HELL` no longer reports an arrow function whose whole body is the call of the callback (`client.on(event, (...args) => callback(type, ...args))`, `render().then(html => callback(null, html), callback)`): it forwards its arguments and nests nothing. A callback used anywhere else on the line, and a pyramid inside such a wrapper, are still reported.
- `DEPENDENCY_CIRCULAR` no longer reports a cycle in which at least one import is erased by TypeScript (its bindings are used only as types). Each candidate cycle is checked with the audited project's own `typescript` (`ts.transpileModule`, with the options of its tsconfig: `verbatimModuleSyntax`, `importsNotUsedAsValues`, `emitDecoratorMetadata`); `typescript` is not a dependency of Muraqib. Without it nothing changes and the module message says the check was skipped. The message also says how many cycles were ignored. The filter was checked with `typescript` 5.9.3, with `typescript` 6.0.3, and with `typescript` 7.0.2 installed together with `@typescript/typescript6` (the 6.x compiler API that Microsoft publishes for projects that use TypeScript 7). The compiler is looked up in the audited project only, in this order: `typescript` when it provides `transpileModule`, then `@typescript/typescript6`; when the second one did the filtering, the module message names it and the compiler version. `typescript` 7.0.2 alone is not supported yet: its package entry point has no `transpileModule`, so the filter is skipped and the module message names the version found and the fix (`npm i -D @typescript/typescript6`, or use `typescript` 5.9.3 / 6.0.3) instead of saying that `typescript` was not found; other versions are untested.
- `ASYNC_THEN_WITHOUT_CATCH` no longer reports, in `.ts`/`.tsx`/`.mts`/`.cts`/`.jsx`: a chain that is the body of an arrow function or follows a one-line `if (...) return`; a `.then` that continues an earlier `.then` chain (one finding per chain); `Promise.resolve().then(...)` (a microtask deferral; `Promise.resolve(value).then` is still reported); a line starting with `:` or `?` (continuation of a ternary); a promise built with `new Promise((resolve) => ...)` that has no reject path. It also looks 30,000 characters back (was 4,000) for the start of a chain.
- The source mask no longer reads a quote or backtick inside a regex literal (`/`/`) as the start of a string or template, which hid the code after it.

### Changed

- `DEPENDENCY_DUPLICATE_PACKAGE` is now reported as `info` (was `warning`).
- `DEPENDENCY_CIRCULAR`: cycles that exist only in types are ignored when the audited project's `typescript` can be resolved (see Fixed).
- `isCommonJsFile` moved from `dependency-guard` to `src/utils/module-kind.ts`, with no behaviour change.
- Plain JavaScript (`.js`, `.mjs`, `.cjs`) stays unread by every async rule. `ASYNC_THEN_WITHOUT_CATCH` was tried there and is left off; turning it on is the revert of one commit (`chore: keep plain JavaScript off ...`).
- In plain JavaScript files, the promise-chain prefilter (`.then(`) and the JSX prefilter skip work that cannot find anything.
- The not-analysed notice reads the extensions rule by rule (`rulesNotApplied`, optional and additive: `schemaVersion` is unchanged).
- `muraqib-agent fix`: the message for a chain it cannot fix in a `.jsx` file no longer says the file needs TypeScript.

### Added

- `examples/demo-app`: a small project with seeded flaws to audit (its README has the demo script); its findings and scorecard are checked against golden files in the tests, and the repository self-audit excludes it.
- `validation/`: a kit to run the audit on a corpus of real projects and sample findings for manual triage, with `docs/validation.md` describing the method and the results.
- README "Try it in 60 seconds" and a `docs/limitations.md` page listing known limitations.
- GitHub issue form (bug report), issue template config and pull request template.

## [1.4.1] - 2026-12-15

> Release note: `v1.3.0` was tagged but never published to npm, and 1.4.0 was published by hand. From 1.4.1 the Release workflow stages the package and the owner approves it.

### Changed

- Includes the `require()` and `.eslintignore` noise fixes below (pull requests #124 and #125 are in this release).
- `DEPENDENCY_DEPRECATED_API` no longer reports `require(` ("use dynamic import()") in CommonJS files: a `.cjs` file, or a `.js` file whose nearest `package.json` (its own folder, then each parent up to the project root) does not say `"type": "module"`. It is still reported in `.js` files of an ES module project and in `.ts` files (`.mjs` files are not read by this guard). The other deprecated-API patterns are unchanged.
- `config-guard` no longer asks for `.eslintignore` when the project does not use ESLint: no `eslint` in `dependencies` or `devDependencies`, no `eslintConfig` field and no `.eslintrc*` file. It already skipped it next to a flat config (`eslint.config.*`); an existing `.eslintignore` is still listed as found.

### Added

- The Release workflow stages the package on npm through trusted publishing (OIDC, no `NPM_TOKEN`, provenance on): it runs `npm stage publish`, and the version goes live only after the owner approves the staged version on npmjs.com (or with `npm stage approve`). The GitHub Release is still created by the workflow when the tag is pushed.
- The audit says which source files a module did **not** analyse, so `ok` is no longer read as "clean" when nothing was checked. `async-guard` and `dead-code-guard` read `.ts`, `.tsx`, `.mts`, `.cts` and `.jsx` only, so on a plain JavaScript project they used to print `ok` over 0 files. The text report now prints `N .js file(s) not analysed by async-guard, dead-code-guard` (modules with the same counts share a line; each extension is listed), and the JSON report and the agent report get an optional `notAnalysed: { "<module>": { files, extensions: { js: N } } }`, present only when a module left a file unread. Files are counted by name only (no file is opened, about 25 ms on 2,000 files) with the guards' own listing: `node_modules`, build output, `.d.ts`, `.min.js`, `public/` assets and test files are left out, so are files in `.muraqibignore` and a `.js` that has a `.ts` of the same name next to it. It is information only: no issue, no severity, no count and no exit code changes, and modules that read every extension (`secret-guard`, `security-patterns-guard`) never show it.
- **Agent report schema:** `schemaVersion` is now `1.3` (additive: the optional `notAnalysed` field). The agent plan schema stays `1.0`.

## [1.4.0] - 2026-12-15

### Upgrade notes

- **New default guards add warnings.** `security-patterns-guard` and `react-guard` run by default, so `muraqib audit` shows two new modules and more warnings on most projects. Leave them out with `--skip-modules security-patterns-guard,react-guard`.
- **Test files are excluded consistently.** Every rule that skips tests now excludes them by the same rule, so some findings in test files disappear. Secrets in test files are now scanned, as non-production (a weak match is skipped, a strong one is a warning).
- **Report schema.** The JSON report and the agent report get an optional `skipped` field, and the agent report `schemaVersion` is now `1.2` (additive).
- **`muraqib-agent plan` hides info items by default.** They are counted; use `--all` to list them.
- **New command:** `muraqib-agent run` (audit, verify, ask once, apply on a new branch, re-audit, report).


### Added

- `security-patterns-guard` (new, runs by default in `muraqib audit`, so **a new module now appears in the audit output of every project**; leave it out with `--skip-modules security-patterns-guard`). It reads `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.mts` and `.cts` (its own extension list; the other guards still read what they did) and reports, always as a non-blocking `warning` and never with a secret value, a query or a command in the message: `SEC_TLS_DISABLED` (`rejectUnauthorized: false`, `NODE_TLS_REJECT_UNAUTHORIZED = "0"`, unless behind an explicit opt-in or development-only condition), `SEC_WEAK_SECRET` (a literal or `process.env.X || "literal"` JWT or session secret that is short, a known default or a placeholder), `SEC_EVAL_INPUT` (`eval` of request input), `SEC_EXEC_INPUT` (`exec`, `execSync` or a shell `spawn` built from request input) and `SEC_SQL_CONCAT` (SQL built from request input by concatenation or interpolation and passed to `query`, `execute`, `raw`, `$queryRawUnsafe` or `$executeRawUnsafe`; parameterized queries, tagged templates, constants and placeholder lists are fine). It skips tests, fixtures, examples, `integration/`, `scripts/`, `test-environment*`, generated and minified files, files over 200,000 characters and a `.js` that has a `.ts` of the same name. Silence a finding with `muraqib-ignore-security` on the line or the line above, or `.muraqibignore`. It is part of the `Security` category of the interactive picker and of `runGuardAudit`. `muraqib-agent fix` keeps every `SEC_*` issue as a manual step. `--skip-security` is unchanged: it still turns off only the HTTP headers check.
- The audit reports the source files it could not analyse. A file over 1 MB, a file with a line over 2000 characters, a file that cannot be read and a file that is not UTF-8 text (UTF-16, or with NUL bytes) are counted once each. The text report prints `N file(s) skipped (over 1 MB: a, line over 2000 characters: b, unreadable: c, not UTF-8 text: d)` only when N is above 0; the JSON report and the agent report get an optional `skipped: { files, reasons }` (`tooLarge`, `longLine`, `unreadable`, `undecodable`). The agent report `schemaVersion` is now `1.2` (the new field is additive, like `ignored`). Files skipped on purpose (a generated banner, a `sourceMappingURL`) are not counted.
- `muraqib-agent fix` prints a one-line notice on stderr when the project has more than 2000 source files, because it audits the whole project again after every fix (about 19 minutes on a project of 4,500 files). Nothing else about `fix` changes.
- README "Scale" section: audit time, memory and a verdict by project size.
- `react-guard` (new, `.tsx` and `.jsx` only, tests and examples excluded): `REACT_ASYNC_EFFECT` (`warning`) reports an `async` callback given to `useEffect`, `useLayoutEffect` or `useInsertionEffect`, whose returned Promise makes React ignore the cleanup. An async IIFE or inner async function inside a sync effect is fine. Silence with `muraqib-ignore-react` on the line or the line above, or `.muraqibignore`. It is part of `muraqib audit`, of the `Code health` category of the interactive picker and of `runGuardAudit`.
- `secret-guard` reports `REACT_PUBLIC_ENV_SECRET` (`warning`): a `NEXT_PUBLIC_`, `VITE_`, `REACT_APP_`, `EXPO_PUBLIC_`, `GATSBY_` or `PUBLIC_` variable whose name says secret, set to a real-looking value in a `.env*` file of the project root (also without git, or when gitignored) or read in source. Public-by-design names (anon, publishable, site key, DSN, Firebase, analytics) are skipped and only the variable name is reported, never the value. `muraqib-agent fix` keeps it, and `REACT_ASYNC_EFFECT`, as manual steps.
- Per-rule file-extension lists (`src/utils/rule-extensions.ts`): async and dead-code rules now read `.tsx`, `.mts`, `.cts` and `.jsx` as well as `.ts`; a rule without a list stays `.ts` only (`DEPRECATED_API`). `.js`, `.mjs` and `.cjs` are not included. Findings on the new extensions are `warning`.
- `muraqib-agent fix` applies the floating-promise fix in `.tsx`, `.mts`, `.cts` and `.jsx` (only inside an `async` function; hook callbacks and JSX handlers stay manual; no TypeScript syntax in `.jsx`), and the planner treats `app/`, `pages/`, `components/` and `lib/` as production code. New `react-app` eval project (38 planted, 20 fixed, 0 wrong, 18 left alone).
- `secret-guard` finds three more hardcoded credentials, all as a non-blocking `warning` (skipped in tests and examples, like the Bearer rule): `Authorization: "Basic <base64>"` (`SECRET_BASIC_AUTH`; the value is decoded and must be a printable `user:password` with a real password, so prose such as `Basic Authentication` and `Basic ${token}` is never reported), `Buffer.from("user:password").toString("base64")` and `btoa("user:password")` (`SECRET_BASIC_AUTH`), and `scheme://user:password@host` (`SECRET_URL_CREDENTIAL`). Sample and placeholder passwords are ignored, and a `DATABASE_URL` stays one issue. `muraqib-agent fix` leaves all three to you, and the explainer and the AI requests redact them.
- `async-guard` finds more dropped promises, all as `warning` (`ASYNC_MISSING_AWAIT`; the severity of the existing findings is unchanged): a call with arguments to an `async` function of the same file (`save(1);`, also over several lines), `this.save(x)` for an `async` method of the same file, a call to an `async` function imported with a relative import (`export async function`, an exported `async` arrow const, a default `async function` of another project file), and `Promise.all`, `allSettled`, `race` or `any` used as a statement. `obj.method()` is never guessed, a name that the file also declares as a synchronous function or method is skipped, and an import from a package, a barrel re-export or a namespace import is not followed.
- `muraqib-agent fix` repairs `ASYNC_THEN_WITHOUT_CATCH` (and a floating `fetch(...).then(...)`, which the audit also reports as `ASYNC_FLOATING_PROMISE`) when the chain is a statement of its own: it appends `.catch((error: unknown) => { console.error(error); })` after the last call (no annotation in a `.jsx` file). The error is logged, not swallowed and not rethrown, so look at the handler. A chain written one call per line gets the handler on its own line, indented like the call before it; the semicolon, comments and CRLF line endings are kept, and a chain that ends in `.finally()` gets the handler after it. A chain that is returned, awaited, assigned, passed as an argument, part of a ternary or logical expression, the body of an arrow function or already handled in part (a `.catch()` in the middle, `.then(ok, fail)`) is left alone, and so is a Cypress `cy.` chain and a chain whose callback calls `done`, `cb`, `callback`, `next`, `resolve` or `reject` (a log-only handler would leave that caller waiting forever). `plan` now reports such a step as `manual` and says why on its `why:` line (new optional `Fixer.screen`, used only when the planner knows the project root; `rankIssues` takes an optional third argument `projectRoot`). `muraqib audit` is unchanged. The evaluation has a fifth project, `promise-chains` (57 planted problems in all: 27 fixed, 0 wrong, 30 left alone).
- `muraqib-agent fix` adds an exposed `.env` file to `.gitignore` (new fix class `env-gitignore`, for `CONFIG_EXPOSED_SECRET` when the file is not git-ignored). It appends only the exposed file names (never `.env.example`, `.env.sample` or `.env.template`), creates `.gitignore` when missing, keeps the existing content, line endings and final newline, never duplicates an entry and changes nothing on a second run. It acts only when git does **not** track the file, which is decided on the real project (`git ls-files`): the verification copy has no `.git`, so the re-audit alone would accept a tracked file. A tracked file stays manual with the advice to run `git rm --cached <file>` (never run by the agent) and to rotate the secrets, which stay in history; a `!` negation, a folder that is not a git repository and a missing `git` stay manual with a reason. `plan` prints the reason on the `why:` line and `fix` now ends with a "Left for you, with the reason" list of the manual steps that have one (at most 10 lines; it also lists the existing `.then()`-chain reasons). `Fixer.screen`, `rankIssues`, `planFromIssues`, `createPlan` (`originalRoot`) and `manualReasonFor` take an optional original root, and the plan summary `byFixClass` has a new `env-gitignore` key. New eval project `env-files`: 60 planted problems in all, 28 fixed, 0 wrong, 32 left alone. `muraqib audit` is unchanged.
- `muraqib-agent run` (new): the whole loop in one command. It audits and prints a compact plan (counts by severity, fixable against manual, hidden info items), verifies the fixes on a temporary copy with the same gate and `--verify-cmd` support as `fix` (listing each verified fix with a note when it changes run-time behaviour, and each rejected fix with its reason), asks ONCE `Apply N verified fix(es) on a new branch? [y/N]` (`--yes` skips it; with no terminal and no `--yes` it changes nothing and exits 2; `--dry-run` stops before applying and writes nothing to the project), applies on a new branch `agent/fix-<time>` with the safety checks of `fix --apply` (git repository, clean tree; never commits, pushes or removes files), audits the REAL project again and prints before/after by severity, the fixes applied, any new issue (with the way back) and what is left for you with reasons. It writes a Markdown report to the OS temp folder (or `--report <file>`) and `--pr-description` prints the PR text. Options also include `--module`, `--all`, `--osv`, `--docker`, `--choose`, `--max-fixes`, `--verify-cmd`, `--verify-timeout`. Exit codes: 0 completed, 1 error or a new issue appeared, 2 usage error. It only composes existing pieces: `plan`, `fix` and `muraqib audit` are unchanged (`applyBlocker` is the read-only part of `createFixBranch`, now exported).

### Changed

- **`muraqib-agent` UX (v1 `muraqib audit` is unchanged):** `plan` prints `what:` and `advice:` for manual steps (JSON gets `recommendation` on them), a verdict line that says what it is based on (new `summary.bySeverity`, additive), and hides info-severity and `UNUSED_EXPORT` steps unless `--all`. `fix` writes its patch to the OS temp directory instead of the project (`--out` overrides; `fix` then `fix --apply` no longer trips over its own file) and ends with a before/after Summary. A patch never carries a secret value as context. An unknown `--module` exits 2 with the list of modules; `--help` works for every command; `pr-description` accepts `--verify-cmd`. The fixer keeps the prefix for `"Bearer <known-format token>"` (`` `Bearer ${process.env.NAME}` ``). The explainer also redacts masked previews such as `sk***678`.

- **Performance:** `dead-code-guard` looks up unused exports in an identifier index built once instead of asking every file for every export, and numbers findings with a line table and a binary search instead of re-splitting the file for each one. Findings are identical (checked on zod, tanstack/query, cal.com and n8n); the dead-code check on n8n (15,000 files) went from 108 s to 13 s and the whole audit from 126 s to 52 s. Small projects are unchanged.
- **Behavior change:** a file that contains NUL bytes or starts with a UTF-16 byte-order mark is skipped (and counted as "not UTF-8 text") instead of being scanned as garbage text.
- **Behavior change on `.ts` (fewer findings):** `EMPTY_FUNCTION` skips intentional no-ops (defaults, `let`/`var` placeholders, handler/callback names, bodies with a comment); text inside comments and template literals is masked for `UNREACHABLE_CODE` and exports; framework entry files are skipped for `UNUSED_EXPORT` and `.mdx`, `.astro`, `.vue` and `.svelte` count as consumers; `ASYNC_CALLBACK_HELL` ignores a callback that is the function's own parameter.
- `public/` is skipped only at the project root or beside a `package.json`, so route folders such as `pages/public/` are scanned.
- **Behavior change (fewer findings in test files):** every rule that skips tests (`includeTests=false`: `async-guard`, `dead-code-guard`, `dependency-guard`, `env-docs-guard`) now excludes test files of every extension through one shared check: `*.test.*`, `*.spec.*`, and anything under `test/`, `tests/` or `__tests__/`. Findings in such files (for example `.js` helpers under `test/`) disappear.
- `secret-guard` also scans `.tsx`, `.jsx`, `.mjs`, `.cjs`, `.mts` and `.cts` files (before: `.ts` and `.js`). Secrets in JSX attributes, `{expression}` containers and template literals are found. The other rules still scan the same extensions as before.
- All source scans skip `build/`, `out/`, `.next/`, `storybook-static/` and `public/` (as well as `node_modules/`, `dist/` and `coverage/`), `*.min.js`, `*.d.mts`, `*.d.cts`, files over 1 MB, files with a single line over 2000 characters, and files whose header says generated / `@generated` / `DO NOT EDIT` / `eslint-disable`, or that end with a `sourceMappingURL` comment.
- Text inside JSX (`Don't`, `http://...`, `/*`, a lone backtick, `</b>...</i>`) is blanked before the line-based masking, so it can no longer hide or invent a comment, string or regex.
- `muraqib-agent fix` adds `await` for the new findings only inside an `async` function; a dropped `Promise.all` (and its siblings) stays a manual step, and a call outside an `async` function is asked about as before. The evaluation has 28 planted problems: 18 fixed, 0 wrong, 10 left alone.

### Known limits

- `async-guard` copies the rest of the file for every line it checks (`following()`, `nextWindow`), so a single file with tens of thousands of lines is slower than linear. Not changed in this release.

### Security

- `muraqib-agent fix` no longer copies a secret value into the patch file. The patch showed up to three lines of context around each change, so a hardcoded key on a nearby line could end up in `muraqib-agent.patch` (which people attach to PRs and chats). The patch now shrinks the context, and leaves a file out of the patch (it is still applied by `--apply`) if a secret would still appear.
- The explainer (`plan --explain`, which sends step text to Gemini when `GEMINI_API_KEY` is set; added in 1.2.0, so 1.2.0 and 1.3.0 are affected) now redacts masked previews such as `sk***678`. Before, the first and last characters of a detected secret were still sent. Nothing is sent without `--explain` and a key.

### Fixed

- `muraqib-agent fix` no longer moves a secret out of client-side code. In a file that ships to a browser or an app (a `.tsx`, `.jsx`, `.vue`, `.svelte` or `.astro` file; a folder named `frontend`, `client`, `web`, `public`, `www`, `mobile`, `app-native`, `ios` or `android`; an import of React, React Native, Expo, Vue, Svelte, Solid, Preact or an Angular browser package; a `"use client"` directive; `window`, `document`, `localStorage`, `sessionStorage`, `navigator` or `import.meta.env` in the code) `process.env.NAME` is undefined or readable by anyone, so the fix would break the app without protecting the key. `plan` now reports such a step as `manual` with the advice (move the call behind a server or API route that holds the key, then rotate it), `fix` and `run` print it, and the Bearer template fix follows the same rule (the old "JSX attribute" skip is now covered by it). When unsure the file counts as client-side. Server code stays auto-fixable, and `.env.example` only gets the names of fixed secrets, so no env read is added for client code. New eval project `client-secrets`: 63 planted problems in all, 29 fixed, 0 wrong, 34 left alone. `muraqib audit` is unchanged.
- `muraqib-agent fix` no longer moves an ordinary word to `process.env` as if it were a secret. When the secret guard matches a weak password-type assignment whose value is only letters and `-`, `_`, `.` or space (no digit, no inner capital: `'forgot-password'`), a type name (`'String'`, `'Number'`) or a value equal to or containing its own key name, `plan` now reports the step as `manual` and says why on its `why:` line, and `fix` skips it. Known token formats and strong passwords are never screened. This was needed because the verification fix (next entry) made the agent keep three wrong strapi secret moves that the image rejection used to hide. **Follow-up for the secret rules, not changed here:** `muraqib audit` still reports this class of plain-word value as a hardcoded secret (a false positive on `*_PASSWORD: 'reset-password'` route and message constants, and on `password: 'String'` in schemas); `muraqib audit` findings are unchanged.

- `muraqib-agent fix` rejected fixes for reasons unrelated to the fix. (1) A project with one large image had every fix rejected ("the fix introduces new issues"): `image-guard` writes the image path relative to the working directory, so the path of the same image differed between the baseline copy and the verification copy and looked like a new issue. Verification now removes the audited folder from every path before comparing (`/` and `\` are the same). (2) `MEMORY_HEAP_FRAGMENTATION` and the other `memory-guard` findings read the heap of the auditing process and could appear only in the second audit, which rejected correct fixes (5 on strapi). `memory-guard` and `network-latency-guard` findings are now left out of the "no new issue" comparison; the targeted issue and every static guard are still checked strictly. `muraqib audit` and its findings are unchanged.
- The redaction applied to issue text before it is sent to an AI provider (`redactSecretsInText`) now hides `NAME_SECRET_KEY=value` and `ADMIN_PASSWORD=value` (an underscore before the word no longer hides it) and Stripe `sk_live_` / `sk_test_` keys.
- `ASYNC_UNHANDLED_PROMISE` no longer reports a `new Promise(...)` that is awaited, returned, assigned, passed as an argument or yielded.
- `ASYNC_CALLBACK_HELL` needs a real callback argument (`callback`/`cb` passed or called with arguments); `callbacks.push(...)`, `callback.mock` and a bare `cb()` no longer count.
- `UNREACHABLE_CODE` no longer treats `//` inside a string or template literal (such as `https://...`) as a comment.
- `UNUSED_EXPORT` counts `.mts`, `.cts`, `.tsx`, `.jsx`, `.mjs` and `.cjs` files as consumers of an export.
- `ASYNC_THEN_WITHOUT_CATCH` no longer reports a `.then(...)` chain whose promise is returned, awaited, assigned, voided or passed as an argument (`return load().then(a)`, `const p = load().then(a)`, `register(load().then(a))`, an object property value): the receiver handles the rejection.
- `ASYNC_FLOATING_PROMISE` no longer reports `fetch(...)` as the first element of a multi-line array (`await Promise.all([\n fetch("/a"),\n ...])`).

## [1.3.0] - 2026-12-14

> The `v1.3.0` tag exists, but its npm publish failed. If 1.3.0 ends up on npm, it contains only what this section lists; everything in 1.4.0 above is not part of it.

### Upgrade note

`muraqib audit` now reports hardcoded secrets and undocumented environment variables by default, and a **critical** secret (a live token, a private key) makes it exit with code 1. CI pipelines that run `muraqib audit` can start failing until the secret is removed, its line is marked `muraqib-ignore-secret`, or its file is listed in `.muraqibignore`. To keep the old behavior, run `muraqib audit --skip-modules secret-guard,env-docs-guard`. Warnings never fail an audit (only with `--fail-on-warning`).

### Changed

- **`muraqib audit` now reports hardcoded secrets and undocumented environment variables by default** (new modules `secret-guard` and `env-docs-guard`). A critical secret finding (a live API token, a private key) now makes `muraqib audit` exit with code 1, so **CI pipelines that run `muraqib audit` can start failing** until the secret is removed (or its line is marked `muraqib-ignore-secret`, or its file is listed in `.muraqibignore`). Environment findings are warnings and only fail with `--fail-on-warning`. To keep the old behavior use `--skip-modules secret-guard,env-docs-guard`. Severities are unchanged: critical for a known-format credential, warning for ambiguous ones and for `.env.example` gaps.
- `.muraqibignore` is now read by `muraqib audit` and `muraqib agent`, not only by `muraqib-agent`. It is applied once after all guards ran. The JSON report gets an optional `ignored: { issues, files }` (present only when something was hidden) and the text report prints `N issue(s) hidden by .muraqibignore`.
- The agent report `schemaVersion` is now `"1.1"` (the only change is the optional `ignored` field).
- `muraqib-agent` no longer has its own secret and env detectors; it plans from the audit. Issues of these kinds now have the module names `secret-guard` and `env-docs-guard` instead of `agent-v2-secrets` and `agent-v2-env`, so their issue ids changed too. Codes (`SECRET_*`, `ENV_UNDOCUMENTED`, `ENV_EXAMPLE_MISSING`) are unchanged. The plan JSON shape is unchanged (plan `schemaVersion` stays `"1.0"`). Because these checks are audit modules, `--modules async` no longer adds secret or env steps to a plan.

- `secret-guard` and `env-docs-guard` treat tests, benchmarks, fixtures, examples and docs (`*.test.*`, `*.spec.*`, `test/`, `tests/`, `__tests__/`, `__mocks__/`, `bench/`, `benchmark(s)/`, `fixture(s)/`, `example(s)/`, `doc(s)/`) as non-production: weak secret matches there are skipped, strong ones are reported as `warning` instead of `critical` (they cannot fail an audit), and environment reads there are not counted. A weak `password = "..."` whose quoted value contains spaces and a weak `Bearer` followed by more words are skipped in every path. Platform-provided variables (`CI`, `GITHUB_ACTIONS`, `CIRCLECI`, `GITLAB_CI`, `TERM`, `HOME`, `PATH`, `XDG_*`, `npm_config_*`, `npm_package_*`, `npm_lifecycle_*`, ...) are no longer reported; `PORT`, `HOST` and credential-like variables still are.
- `secret-guard` reports a private key only when key material follows the PEM header (a base64 run of at least 40 characters on one line, which is below any real key line of 64 or 76). A header alone, in a comment, in a pattern table, or with a `${key}` interpolation (a key built at run time) is not reported, in any path.
- The agent planner ranks code in `bench/`, `benchmark(s)/` and `__mocks__/` with tests and examples (the shared `isNonProductionPath` check).

- `muraqib-agent plan`, `fix` and `pr-description` accept `--osv` and `--docker` (off by default). They switch on the v1 scan layer for the plan only: its issues are `manual` steps (no file or line needed) that carry the scan layer's advice in a new optional `recommendation` field of the plan step (set only for scan issues; plan `schemaVersion` stays `"1.0"`). The re-audit that verifies a fix never receives them, so verification stays offline, and a plan made with them is not reused as a verification baseline.
- Each fixer now declares the issues it handles (`Fixer.handles(issue)`); the planner's `classifyIssue` asks the registered fixers, so there is one place per fix class. The classification is unchanged. **Custom `Fixer` implementations must add `handles`.**
- `muraqib-agent` keeps a Bearer-token finding and any secret found in a test, example, benchmark or documentation file as a `manual` step (they were `hardcoded-secret`): replacing `"Bearer <token>"` with `process.env.NAME` would drop the `Bearer ` prefix, and a fixture needs its sample value. The evaluation has 23 planted problems (was 20): 15 fixed, 0 wrong, 8 left alone.
- The roles are documented: `src/agent` is the read-only audit API for external AI agents, `src/agent-v2` is the planner and the verified fixers and detects nothing itself.

### Fixed

- `secret-guard` now finds `Authorization: "Bearer <token>"` when a quote, a backtick, `)`, `,` or `;` directly follows the token (the rule required a space or the end of the line). A Bearer token needs at least 20 characters, so prose such as `"Missing Bearer token"` is not matched; a shorter token followed by a space is no longer reported either.
- `secret-guard` scanned `*.test.ts` but not `*.spec.ts` or `tests/`. It now scans all test files by default, under the existing non-production rules (a weak match is skipped, a strong one is a `warning`, never `critical`), so tests cannot fail an audit. Pass `includeTests: false` to `SecretGuard.forProject` to leave them out.
- The file scanner left out `tests/` only at the project root; a nested `packages/x/tests/` was scanned as source by the other guards. It is now left out at any depth.
- In an env file (`.env`, ...) an exposed value stays one critical issue even when an advisory secret match is on the same line.
- `runGuardAudit()` (library API) now runs the same guards as `muraqib audit`, including `secret-guard` and `env-docs-guard`, and hides the issues of files listed in `.muraqibignore` (`issues` and `summary` are counted after the filter). Library users can therefore see new `SECRET_*` and `ENV_*` issues. The public types did not change.
- `muraqib audit --skip-modules ...` was routed to the legacy 13-module workflow (any flag starting with `--skip-` was). Only the exact legacy flags (`--skip-env`, `--skip-network`, `--skip-memory`, `--skip-security`, `--skip-dead-code`, `--skip-dependencies`, `--skip-async`, `--skip-config`, `--skip-performance`, `--skip-optimizer`, `--skip-render-blocking`) go there now.

### Added

- `secret-guard` reports a secret-named key (`apiKey`, `secret`, `clientSecret`, `accessToken`, `"api_key"`, ...) assigned a random-looking quoted value of at least 32 characters as a `warning` (`SECRET_API_KEY`; never `critical`, never blocking). Placeholders, sample words (`example`, `dummy`, `test`, `fake`, `mock`), URLs, paths, interpolations, empty values and `process.env` reads are not reported, and a secret that another rule already reported is reported once. `muraqib-agent fix` moves such a value to `process.env.NAME` and the verification gate accepts it only when the issue is gone and nothing new appears.
- `--skip-modules <list>` for `muraqib audit` and `muraqib agent`: leaves out the modules whose name contains one of the given strings (comma-separated, case-insensitive, same matching as `--modules`).
- `SecretGuard` has a project scope (`SecretGuard.forProject`) next to the added-lines scope used by the git hook (unchanged). New `EnvDocsGuard` compares the environment variables the source reads with `.env.example`.

## [1.2.0] - 2026-11-03

### Added

- `muraqib-agent`, a separate command (v1 and `src/index.ts` are unchanged; code in `src/agent-v2/`, see its README and `EVALUATION.md`):
  - `plan`: a deterministic, offline ranking of what to fix first (severity, then auto-fixable, then location), as text or `--json`. Adds detectors for hardcoded secrets in source and for environment variables missing from `.env.example`.
  - `fix` / `fix --dry-run`: proposes fixes and writes one patch file; `fix --apply` applies them on a new `agent/fix-<time>` branch after asking about each one, without committing. Fixers: add a missing `await` (asks before making a function `async` or adding `.catch`), move a hardcoded secret to `process.env.NAME` and document it in `.env.example` (warns to rotate it), and create or complete `.env.example`. Every fix is applied to a temporary copy and re-audited, and is kept only if its issue disappears and no new one appears. Fixes that remove a secret are never written to the patch file.
  - `plan --explain [--lang ar|en]`: optional explanations from Gemini with a free key (`GEMINI_API_KEY`, optional `@google/genai`), one batched request for the top steps, secrets redacted before sending, a disk cache, at most 3 requests per run with retries after 429 and 503, and an automatic fallback to built-in explanations. The model defaults to the alias `gemini-flash-lite-latest` and can be changed with `MURAQIB_AGENT_MODEL`.
  - `pr-description`: writes a PR description from the real verification result. `eval`: runs the fixers on three built-in projects with known problems and reports correct, asked and wrong fixes.
  - `fix --verify-cmd <command>` (repeatable) and `--verify-timeout <s>`: also run your own commands (for example `npm run type-check`) on the fixed copy; a fix that makes a passing command fail is rejected. Commands that already fail before the fix are ignored.
  - The `.env.example` detector also reads one-line destructuring (`const { PORT, DB_URL: url } = process.env`).
  - Fewer false positives: `process.env.X` inside comments and string literals is not an environment read, public certificates are not reported as secrets, weak secret hits on comment-only lines are dropped, and the secret fixer never rewrites a commented line.
  - Fix sessions reuse the audit already done for the round and for verification in propose mode (about 1.7x to 2.1x faster).

### Removed

- The shield-and-eye logo: it is gone from the documentation web view and from the VS Code extension (`images/icon.png` and `icon.svg` were deleted and the manifest `icon` field was removed), and the README no longer uses it.

## [1.1.0] - 2026-10-18

### Added

- VS Code extension release pipeline: the extension (`extension/`) is no longer private, has a 128x128 icon, and `npm run package` now builds a self-contained `.vsix` (the core and its production dependencies are installed into a clean staging directory, because vsce does not follow the development `file:..` symlink). The `Release VS Code extension` workflow publishes it to the Visual Studio Marketplace (`VSCE_PAT`) and, when `OVSX_PAT` is set, to Open VSX, on an `extension-v<version>` tag; CI now type-checks, lints, tests and packages the extension on every change.
- Guards for the audits that only existed as workflow functions: `BundleBudgetGuard`, `RenderBlockingGuard`, `HttpOptimizerGuard`, `CachePerformanceGuard` and `EnvGuard` (all `BaseGuard`s, exported, with `GuardFactory` methods and opt-in `createAllGuards` settings). `BaseGuard.skipped()` reports a check that had nothing to measure (status `ok` plus an info issue coded `CHECK_SKIPPED`). `runBundleAudit`, `runEnvAudit`, `runPerformanceAudit`, `runOptimizerAudit` and `runRenderBlockingAudit` now run through these guards; their results are unchanged.
- Git hooks: `muraqib hook install` adds a pre-commit hook that scans only the staged changes (`git diff --cached`, added lines only) for secrets and blocks the commit on real credentials, in well under a second; `--pre-push` opts in to the heavier security audit before pushing; `muraqib hook uninstall` removes exactly Muraqib's marked blocks. Existing hooks, `core.hooksPath` and Husky are respected, and a missing binary or internal error never blocks git. `MURAQIB_SKIP_HOOKS=1` and `--no-verify` bypass, and `muraqib-ignore-secret` on a line suppresses a false positive.
- `SecretGuard` (a `BaseGuard`) for scanning added lines, and `findSecrets()` which says whether each match is strong enough to block.
- Security scorecard & compliance report: a pure, deterministic 0-100 score (`calculateScorecard`) broken down by severity (critical/high/medium/low) and domain (security/dependencies/code quality), where any critical finding hard-caps the score at 59. Rendered as Markdown (README badge, CI step summary) via `muraqib audit --report` / `--format md`; golden-file tested.
- Dynamic documentation: `npm run docs:generate` (`scripts/generate-docs.mjs`) derives `docs/REFERENCE.md` and the `<!-- AUTO:... -->` blocks in README.md, API.md and CONTRIBUTING.md (versions, badges, requirements, guards, CLI flags, npm scripts, public API, CI workflows) from the source, `package.json` and `.github/workflows/`. `npm run docs:check` fails when they are stale; the new `docs-check` CI job enforces it and the `Docs` workflow opens a refresh PR automatically.
- VS Code extension in `extension/` (separate package, built against the repository's `muraqib-core`): `Muraqib: Run Audit`, `Show Documentation` and `Show Last Report` commands; an audit report webview grouped by severity and module with scanner coverage, a strict nonce CSP, validated `postMessage` messages and an "open file at line" action restricted to the workspace; Problems-panel diagnostics; a status bar issue counter; and `muraqib.*` settings. Arabic/RTL friendly.

### Changed

- Removed the unused `rules/http1-advisor`, `utils/font-validator` and `shared/progress` modules. Package-manager detection is shared (`utils/manager-detector` now also knows `bun` and the `packageManager` field) and the four public engines share one `ValidationIssue` type.
- The two secret detectors (`src/ai/secret-detector.ts`, `src/core/helpers/secret-detector.ts`) are merged into one module, `src/core/secret-detector.ts`, with a single table of token formats shared by text scanning and env/package value checks. The public `detectSecretsInText`, `detectSecretsInEnv` and `assessSecretRisk` behave as before. Tokens are now also recognised for GitHub fine-grained and `gho_`/`ghu_`/`ghs_`/`ghr_` tokens, Slack, OpenAI-style `sk-` keys, Google API keys and JWTs in free text, and secrets are masked completely when 8 characters or shorter.
- CI/CD hardening: least-privilege `permissions`, `type-check:tests` in CI, no full-history checkouts, audit workflow limited to `main`/`develop`/PRs with concurrency control, and the release workflow now verifies that the tag matches `package.json`, type-checks and checks generated docs before publishing.
- Documentation corrected to match the code: package name (`@muraqib/core`), Node/TypeScript/Vitest versions, CI job list, guard descriptions.
- **Behaviour change:** `loadEnv` (and `createEnv`'s `envFilePath`) no longer lets a `.env` file replace a variable that is already set in the real environment. Pass `override: true` to `loadEnv`, or `overrideProcessEnv: true` to `createEnv` / `createEnvWithPresets`, to restore the previous behaviour. The returned record holds the values actually in effect. In verbose mode an undefined `$VAR` reference now logs a warning that points to single quotes / `\$`.

### Fixed

- Scan layer false positives: `PORT` accepts 1-65535 (80 and 443 are valid), `DATABASE_URL` accepts every common database scheme (`mysql://`, `mongodb://`, `file:` ...) instead of PostgreSQL only, `AWS_REGION` accepts `us-gov-*` style regions, and `MONGODB_URL` is validated like `MONGODB_URI`. Generic `*_URL` variables may use `mysql://`/`mariadb://`.
- Scan-layer `.env` parser (`parseEnvFile`) accepts the `export` prefix and multi-line quoted values (for example PEM keys), and reports findings under the project-relative file name rather than the absolute path.
- Compatibility engine compares versions with `semver` (`next@14.10` is no longer treated as `14.1`) and evaluates the whole `engines.node` range.
- `OSV_API_URL` is parsed when a query runs, so a malformed value is reported by the scan instead of crashing the CLI on import; the 5 MiB OSV response limit is enforced while the response streams in.
- A `.env` file that cannot be read, or a detected validation engine (`zod`, `valibot`, `arktype`) that is not installed, no longer aborts the whole scan: the gap is reported as a finding and coverage entry and the OSV/Docker scanners still run.
- Dead-code guard: a trailing `muraqib-ignore-dead` / `muraqib-unreachable` comment now silences only its own line (a comment-only marker line still silences the file), and the marker inside a string literal is ignored, so the guard no longer skips its own source.
- File scanner ignores `node_modules`, `dist` and `coverage` at any depth (monorepo workspaces) and skips unreadable files instead of aborting.
- Render-blocking detection reads tag attributes (not substrings): `defer`/`async` in any position, module scripts and non-JavaScript script types are not blocking, `<head lang="en">` and minified single-line documents are handled. `runRenderBlockingAudit` now reuses `performRenderBlockingAudit`.
- Report boxes and the header banner are aligned when they contain color codes, the renderers share one silent flag with the logger, and `NO_COLOR` disables ANSI colors.
- `collectAuditResults` passes the module filter to the orchestrator (`moduleFilter`) so unselected guards no longer run.
- Package-manager commands run by the resolution applier/verifier use a 64 MiB output buffer so a verbose install is not reported as a failure.
- `createEnv` typing: with no `clientPrefix` every key matched the default `""` prefix, so any `server` schema failed to compile. The prefix checks now apply only when a concrete prefix is given (and the "logical error" message no longer says "financial").
- Server/client separation is now enforced at runtime: with `isServer: false` only the `client` schema is validated and reading a server-only key from the returned env throws instead of returning `undefined`.
- `.env` parser: quoted values may span several lines (`"..."`, `'...'`, backticks); only double quotes decode `\n`/`\"`/`\\`; single-quoted and backtick values are literal (no `$VAR` expansion); `\$` writes a literal dollar; `#` starts a comment only after whitespace (so `pa#ss` survives); a BOM and invalid keys are ignored; an unterminated quote no longer swallows the rest of the file. `${VAR:-default}` now also falls back for empty values and `${VAR-default}` only for unset ones; references resolve through chains and later keys, and a self-reference such as `PATH=$PATH:/x` uses the real value instead of looping.
- A `PRIVATE KEY` header without an algorithm (`-----BEGIN PRIVATE KEY-----`, PKCS#8) or with another (`OPENSSH`, `ENCRYPTED`) was not detected in text; `urlCarriesSecret` no longer throws on a URL password with malformed percent-encoding.
- Preserve scan policy outcomes in the unified CLI: medium findings block `prod`, and scanner failures return exit code 3 rather than a generic findings exit code.
- Retain scanner coverage, scanned/skipped inputs and diagnostics in unified and agent reports; display them in text, HTML, CSV and interactive output.
- Report thrown scan execution errors as unreliable audits, including in the agent API.
- Complete missing platform-specific dependency entries in `package-lock.json` so clean `npm ci` installs work, without changing existing package versions.

### Tests

- Add integration regressions for build/prod policies, high findings, partial coverage, failed/crashed scanners and agent failure propagation.


## [1.0.3] - 2026-10-13

### ⚠️ Changed (breaking for `audit --json` consumers)

- One severity vocabulary everywhere: `critical` / `error` / `warning` / `info`. The classic report summary (`audit --json`, text, HTML and CSV) now uses these names instead of `critical` / `high` / `medium` / `low`, matching its own issue entries and the `AgentReport`. Rename `summary.high` → `summary.error`, `summary.medium` → `summary.warning`, `summary.low` → `summary.info`

### 🐛 Fixed

- `--upgrade` now runs package-manager detection, migrations and the build check inside the target project (`--path`) instead of the process working directory, and only reports packages that actually changed
- Remote presets (`remotePresetUrl`) now require an HTTPS URL, time out after 10 s and are validated against a strict schema (valid npm package names, bounded sizes); invalid payloads fall back to the local presets
- Upgrade orchestrator output goes through the shared logger, so silent mode is honoured
- Web view CSP now also sets `base-uri 'none'` and `form-action 'none'`
- `async-guard` no longer reports code that lives inside string/template literals or comments (e.g. the browser script embedded by the web view)
- `ValibotEngine` now reports the real field path of each failure instead of always `root`

### ✨ Added

- Documentation Web View: a self-contained, tabbed HTML page (`dist/webview/index.html`) and a `getWebviewHtml(nonce)` helper for VS Code webviews, with no new dependencies
- Guided interactive mode (`muraqib audit -i`): pick audit categories (Full, Security, Performance & images, Configuration, Code health), optional security URL prompt, colour-coded report with per-module results, prioritised next steps, and follow-ups (recommended fixes grouped by severity, show every issue, a paste-ready prompt to hand the findings to an AI assistant, save an HTML report), repeated until you finish. `-i` without a terminal prints a one-line note and runs normally. Direct flags and CI behaviour are unchanged
- `muraqib-core/webview/index.html` subpath export so tools and VS Code wrappers can resolve the generated page

## [1.0.1] - 2026-10-11

### 🐛 Fixed

#### Packaging & Publishing
- Ship `dist` and `bin` in the npm tarball via an explicit `files` whitelist (previously fell back to `.gitignore`), excluding compiled `*.spec.*` files
- Add `repository`, `bugs` and `homepage` metadata to `package.json`
- Add a `prepublishOnly` guard that runs build and tests before every publish

### 🧹 Changed

- Enable `exactOptionalPropertyTypes` in `tsconfig.json` and add `tsconfig.test.json` for type-checking specs
- Remove the stale `AUDIT.md` and one-off helper scripts under `scripts/`
- Unify the duplicated audit CLI: `src/scan/cli.ts` now only serves `resolve`, `image` and `runtime`; `muraqib audit` (with the new `-e/--env` and `--engine` flags) is handled solely by the primary CLI. `npm run scan` now runs `muraqib audit --osv`

### ✅ Tests

- Add unit tests for `cache-guard`, `manager-detector` and `resolve-workflow`

## [1.0.0] - 2026-10-07

### ✨ Added

#### SECTION 1: Foundation & Setup
- TypeScript 6.0+ strict configuration
- Comprehensive ESLint configuration
- Vitest with 85% coverage requirements
- GitHub Actions CI/CD pipeline

#### SECTION 2: Core Audit Modules (13+)
- **Memory Guard**: Heap/memory leak detection
- **Security Guard**: XSS, SQL injection, vulnerability detection
- **Dependency Guard**: Circular dependency detection
- **Async Guard**: Floating promises, missing awaits
- **Bundle Budget**: 14KB bundle size enforcement
- **Cache Guard**: Cache strategy validation
- **Dead Code Guard**: Unused code detection
- **Image Guard**: Image size optimization
- **Network Latency Advisor**: Network performance analysis
- **Optimizer Engine**: HTTP/2 and cookie optimization
- **HTTP Probe**: Protocol detection and measurement

#### SECTION 3: AI Integration & Enhanced Scanners
- **Docker Guard**: Dockerfile security validation
  - Base image version pinning detection
  - Root user execution detection
  - Hardcoded secret detection
  - Health check validation
  
- **Compatibility Guard**: Package compatibility auditing
  - Node.js EOL version detection
  - Deprecated package detection
  - Peer dependency conflict resolution
  
- **Secret Detector**: Sensitive information detection
  - API key detection
  - JWT token detection
  - Database URL detection
  - Private key detection
  
- **AI Advisor**: AI-powered recommendations
  - Confidence scoring
  - Context-aware suggestions
  - Code examples

#### SECTION 4: Enhanced Scanners
- **Render-Blocking Detector**: Identify render-blocking resources
  - CSS in head detection
  - Synchronous script detection
  - Font file optimization
  
- **HTML Scanner**: Comprehensive HTML validation
  - DOCTYPE detection
  - Character encoding validation
  - Alt text verification
  - Deprecated tag detection
  
- **Config Guard**: Project configuration validation
  - tsconfig.json validation
  - package.json field checking
  - ESLint configuration validation

#### SECTION 5: CLI & Output Rendering
- **CLI Interface**: Command-line argument parser
  - Flexible option handling
  - Modular selection (--modules)
  - Verbose logging
  
- **Output Formatters**:
  - **Text**: Human-readable terminal output with ASCII art
  - **JSON**: Machine-readable format for CI/CD
  - **HTML**: Interactive styled reports with charts
  - **CSV**: Spreadsheet-compatible export
  
- **CLI Features**:
  - Help system (--help)
  - Version info (--version)
  - File output (--output)
  - Fail on warning (--fail-on-warning)

#### SECTION 6: Testing & Quality
- Comprehensive test suite (47 tests)
- Docker Guard tests (7 tests)
- Compatibility Guard tests (6 tests)
- Config Guard tests (7 tests)
- Dead Code Guard tests (10 tests)
- Bundle Budget tests (10 tests)
- Image Optimizer tests (10 tests)
- Network Latency tests (10 tests)

#### SECTION 7: Documentation & Release
- Comprehensive API documentation (API.md)
- Contributing guidelines (CONTRIBUTING.md)
- Changelog (this file)
- Updated README with all features
- Type definitions for all modules

### 🏗️ Architecture

- **BaseGuard**: Abstract base class for audit modules
- **StandardSchemaV1**: Universal schema compatibility
- **Unified Type System**: Consistent AuditResult interface
- **Modular Design**: Independent, composable audit modules
- **Error Handling**: Structured error reporting

### 🖥️ CLI

- `muraqib audit` with `--osv`, `--docker` and `--ai-advisory` (scan layer merged into the same report)
- `muraqib resolve` (evidence-based dependency resolution with approval and rollback)
- `muraqib image --image <name>` (Trivy) and `muraqib runtime --container <name>` (read-only inspection)
- Exit codes: `0` clean, `1` blocking findings, `3` scanner failure

### 🧩 Unified Result Model

- A single `AuditIssue` model across guards and the scan layer (`ScanIssue` extends it)
- `UnifiedAuditResult.issues` is the sorted `AuditIssue[]` produced by the orchestrator
- The legacy `Finding` model (`Finding`, `createFinding`, `FindingCollector`, `BaseGuard.toFindings`, `UnifiedAuditResult.findings`) was removed before this first release

### 📊 Statistics

- **Total TypeScript Files**: 49
- **Total Test Cases**: 777 (Vitest)
- **Test Coverage**: 90.7% statements · 85.6% branches · 90.8% functions · 93.3% lines
- **Audit Modules**: 15+ dedicated auditors
- **Output Formats**: 4 (text, json, html, csv)
- **CLI Options**: 10+ command-line arguments

### 🔐 Security Features

- Secret detection (API keys, tokens, private keys)
- Security header validation
- XSS prevention detection
- SQL injection prevention
- Docker security checks
- Hardcoded secret detection

### 🚀 Performance Features

- Memory leak detection
- Bundle size monitoring
- Network latency analysis
- Dead code detection
- Image optimization
- HTTP/2 support detection
- Render-blocking resource detection

### 📦 Dependencies

**Core Dependencies:**
- zod@3.x (schema validation)
- valibot@0.x (schema validation)
- arktype@2.x (schema validation)
- axios@1.x (HTTP requests)
- chalk@5.x (CLI colors)
- glob@10.x (file globbing)
- semver@7.x (version parsing)
- cron-parser@4.x (schedule validation)

**Development Dependencies:**
- typescript@6.0+ (type checking)
- vitest@2.x (testing framework)
- @typescript-eslint/parser (ESLint support)
- @typescript-eslint/eslint-plugin (TypeScript rules)

### 🔄 Module Organization

```
src/
├── core/
│   ├── types.ts                    # Unified type definitions
│   ├── base-guard.ts               # Abstract base class
│   ├── memory-guard.ts             # Memory leak detection
│   ├── security-guard.ts           # Security analysis
│   ├── dependency-guard.ts         # Dependency analysis
│   ├── async-guard.ts              # Async pattern detection
│   ├── docker-guard.ts             # Docker validation
│   ├── compatibility-guard.ts      # Package compatibility
│   ├── config-guard.ts             # Config validation
│   ├── performance/
│   │   ├── auditor.ts              # Cache auditing
│   │   ├── image-guard.ts          # Image optimization
│   │   ├── network-latency-advisor.ts
│   │   ├── optimizer-engine.ts     # HTTP optimization
│   │   ├── render-blocking.ts      # Render blocking
│   │   └── html-scanner.ts         # HTML validation
│   └── performance-specific modules
├── rules/
│   ├── bundle-budget.ts            # Bundle size limits
│   ├── cache-guard.ts              # Cache strategies
│   └── dead-code-guard.ts          # Dead code detection
├── ai/
│   ├── secret-detector.ts          # Secret detection
│   └── advisor.ts                  # AI recommendations
├── cli/
│   ├── types.ts                    # CLI types
│   ├── formatters.ts               # Output formatting
│   └── index.ts                    # CLI entry point
└── index.ts                        # Main export
```

### ✅ Validation

- **TypeScript**: Strict mode with no implicit any
- **Type Safety**: 100% type-safe implementations
- **Build**: Clean compilation (0 errors)
- **Tests**: All 47 tests passing
- **Linting**: ESLint pass
- **Formatting**: Consistent code style

### 🎯 What's Next

Potential future enhancements:
- Machine learning for anomaly detection
- Integration with popular CI/CD platforms
- Web-based dashboard
- Real-time monitoring capabilities
- Custom rule builder
- Plugin system for third-party auditors

---

## Versioning

This project follows [Semantic Versioning](https://semver.org/):
- MAJOR version for incompatible API changes
- MINOR version for new features (backward compatible)
- PATCH version for bug fixes

## Contributors

- **Aya Almadhon** - Core audit modules and architecture
- **Jenan** - AI integration and advanced features

## License

ISC © 2026 Aya Almadhon & Jenan

---

## How to Upgrade

### From Previous Versions

This is the initial 1.0.0 release. No upgrade path from previous versions.

### Breaking Changes

No breaking changes in 1.0.0 (initial release).

---

## Support

- 📖 Documentation: [API.md](API.md)
- 🤝 Contributing: [CONTRIBUTING.md](CONTRIBUTING.md)
- 🐛 Issues: [GitHub Issues](https://github.com/Muraqib-Core/muraqib/issues)
- 💬 Discussions: [GitHub Discussions](https://github.com/Muraqib-Core/muraqib/discussions)

---

**For detailed information about each feature, please refer to the [API Reference](API.md) and [README](README.md).**
