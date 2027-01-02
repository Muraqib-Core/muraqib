---
title: CLI usage
type: reference
created: 2026-11-04
updated: 2026-12-23
sources:
  - code: src/cli/args.ts
  - code: src/core/audit-exit-code.ts
  - code: src/cli/text-report.ts
  - code: src/orchestrator/baseline.ts
  - code: src/scan/cli/resolve-workflow.ts
verified_at: 185e41e
---

# CLI usage

> Part of the [Muraqib documentation](../README.md). AI agent commands are in [ai.md](ai.md) and [agent-v2.md](agent-v2.md); CI setup is in [ci.md](ci.md).

## 📟 CLI Usage
After `npm run build`, the `muraqib` binary (`bin/muraqib.js`) exposes five commands.

| Command | Purpose |
|---------|---------|
| `muraqib audit` (default) | Run the guard modules, optionally adding the scan layer (OSV, Docker, AI advisory) |
| `muraqib resolve` | Interactive, evidence-based dependency resolution with an approval step and rollback |
| `muraqib image --image <name>` | Scan an existing local Docker image with [Trivy](https://trivy.dev) (must be installed) |
| `muraqib runtime --container <name>` | Read-only inspection of a running Docker container |
| `muraqib hook install` / `uninstall` | Git hooks: block commits that stage secrets; opt-in security audit before push |

### `audit` options

```bash
muraqib audit                              # text report of every module
muraqib audit --format json                # json | text | html | csv | md | sarif
muraqib audit --format html -o report.html # write the report to a file
muraqib audit -p ./my-app                  # audit another project root
muraqib audit -m memory-guard,security-guard  # only matching modules
muraqib audit --fail-on warning            # exit 1 on warnings too (same as --fail-on-warning)
muraqib audit --fail-on=critical           # exit 1 only on critical findings
muraqib audit --report -o "$GITHUB_STEP_SUMMARY"  # Markdown security scorecard
```

| Flag | Effect |
|------|--------|
| `--osv` | Add the scan layer: check dependencies against [OSV](https://osv.dev) for known vulnerabilities: every version in `package-lock.json`, `yarn.lock` or `pnpm-lock.yaml` (workspaces and indirect dependencies included), or the root `package.json` declarations when there is no lockfile. When the root has no `package.json`, every nested app (`backend`, `apps/web`) is checked |
| `--docker` | Add the scan layer: Docker configuration discovery (Dockerfile / Compose) |
| `--ai-advisory` | Add the scan layer plus an optional AI advisory (needs `GEMINI_API_KEY` or `GOOGLE_API_KEY`; secrets are redacted before anything is sent and the call is aborted if one survives; see [[limitations]]) |
| `-p, --project <path>` | Project root (default: current directory) |
| `-f, --format <fmt>` | `text`, `json`, `html`, `csv`, `md` (`markdown` is accepted as an alias) or `sarif` (SARIF 2.1.0 for code-scanning tools) |
| `--report` | Shorthand for `--format md`: the security scorecard and compliance report |
| `-o, --output <path>` | Write the report to a file instead of stdout |
| `-m, --modules <list>` | Comma-separated module name filter |
| `--skip-modules <list>` | Comma-separated module names to leave out (same matching as `--modules`) |
| `--fail-on <level>` | Lowest severity that exits `1`: `critical`, `error` (default), `warning` or `info`. Accepts `--fail-on x` and `--fail-on=x`. Any other value exits `2` and lists the valid ones. See [[ci]] for which level to pick |
| `--fail-on-warning` | Synonym of `--fail-on warning`. With both flags the stricter (lower) level applies |
| `--no-ignore` | Disregard `.muraqibignore` and `muraqib-ignore-secret`. Without it, suppressed secrets are still listed, and a critical one still fails the run in CI (see [[guards]]) |
| `--workspaces` | Also check the nested packages of a project that has a `package.json` at the root: the ones the `packages not checked` line names, declared as workspaces or not. `compatibility-guard`, `config-guard` and `dependency-guard` do so; what the root covers, and a cause several packages share, is not repeated for each package (see [[config-audit]]). A package whose `package.json` is a link out of the project is not read and stays on that line, which then gives the reason instead of `(use --workspaces)`. Changes nothing for a single app, or for a split project without a root `package.json` (its apps are always checked). Exits `2` next to a workflow-runner flag such as `--skip-env` |
| `--baseline <file>` | Hide the findings the baseline file already accepts, so only new findings count (see [Baseline](#baseline-adopt-muraqib-on-an-existing-project)). A relative path is resolved against the project root. A missing or invalid file is an error (exit `1`) |
| `--update-baseline` | Record the current findings as the baseline and exit `0`. Writes `.muraqib-baseline.json` in the project root, or the file named by `--baseline` |
| `--prune` | With `--baseline <file>`: remove from the file the accepted findings that no longer occur. Adds nothing, and new findings still fail the run. Cannot be combined with `--update-baseline` (exit `2`) |
| `-i`, `--interactive` | Guided mode: choose what to audit, review colour-coded results, then fixes / AI hand-off / HTML report (terminal only) |
| `--no-interactive` | Disable the spinner and prompts in a terminal |
| `--all` | Text report without limits: every rule, every location and every finding in full (message and recommendation), every module line and the severity key. Cannot be combined with `--max-lines`. `--json`, `--format html/csv/md` are never shortened |
| `--max-lines <n>` | Text report: line budget before the footer (default `60`, whole number of at least `10`). A smaller or invalid value is an error (exit `1`) |
| `-q`, `--quiet` | Text report: only critical and error findings (grouped by rule), then one summary line. Works with `--all` and `--max-lines`; exit codes are unchanged |
| `-v, --verbose` | Verbose logging |

A `--modules`, `--skip-modules` or `--format` value that matches nothing is a usage error (exit 2), as is a filter that leaves no module to run.

#### Baseline: adopt Muraqib on an existing project

A project with years of findings cannot fix them all before it turns on a CI gate. A baseline is a snapshot of today's findings: later runs hide what the snapshot accepts and fail only on what is new.

```bash
muraqib audit --update-baseline                        # once: record today's findings, exit 0
muraqib audit --baseline .muraqib-baseline.json        # every CI run: fail only on new findings
```

Commit the baseline file. It is a sorted JSON list, so a change shows up in review line by line.

A secret finding is also identified by a hash of the line that holds the value (the whole block for a private key), so a different secret in the same place is reported even though the message hides the value. Editing that line makes the finding new. Run `--update-baseline` once to add the hashes to a baseline written by an older release.

- **What identifies a finding:** the module, the rule code, the project-relative file (`/` separators, so a file written on Windows matches on Linux) and the message. The **line number is not used**, and neither is a `line 42` or `file.ts:42:7` inside the message, so adding code above a known finding does not make it new.
- **Counts:** identical findings in one file share an entry with a `count`. Adding a second identical finding next to a known one reports the new one.
- **The scan layer is covered too** (`--osv`, `--docker`, `--ai-advisory`). Its findings are identified the same way (an OSV finding includes its advisory ids in the message, so a new advisory on a package, or a version change, is a new finding). After the accepted findings are hidden, the scan layer's blocking policy is applied again to what is left (`build` blocks on critical and high, `prod` also on medium), so a run whose only blocking findings were accepted exits `0`. A baseline written before you turned the scan layer on has no scan entries: run `--update-baseline` once with the same flags you use in CI.
- **Use `--workspaces` in every run that shares the baseline, or in none.** A run without it does not check the nested packages, so their accepted findings count as "no longer occur" although nothing was fixed. The exit code is not affected and the file is not changed, but adding `--prune` (or `--update-baseline`) to such a run removes them from the file, and the next run with `--workspaces` reports them as new and can fail. Record them again with `--workspaces --update-baseline`. In the same way, turning `--workspaces` on for the first time reports the findings of the nested packages as new, and so can an upgrade that checks more in them.
- **What it never hides:** a scanner failure (exit `3`). `.muraqibignore` is applied first.
- **Reading the result:** with a baseline the text report always prints `N finding(s) hidden by the baseline` and, when something was fixed, how many baselined findings no longer occur. The JSON report carries `baselined: { issues, resolved, updated }` (plus `pruned` with `--prune`). In SARIF every remaining result has `baselineState: "new"` and the run has `properties.baseline: { hidden, resolved }`.
- **Shrinking it:** the baseline never changes by itself. After fixing findings, run `muraqib audit --baseline <file> --prune`: it removes what is gone and adds nothing, so the diff of the file only deletes lines. `--update-baseline` instead records every current finding, new ones included, so review its diff.
- Only `muraqib audit` supports it; the other commands refuse the flags (exit `2`).

#### Reading the text report

The default text report is built to be read from the top, within **60 lines before its footer** (the footer is the scanner coverage, a one-line `--all` hint and `End of Report`):

1. **Summary**: totals by severity, what `.muraqibignore` hid, files skipped or not analysed, packages of a monorepo whose settings were not checked (the header names the apps of a project without a root `package.json`), how many modules ran, were skipped or failed.
2. **Modules**: only the modules that did *not* run (skipped, failed) with the reason. `--all` lists every module.
3. **Fix first**: the top 5 rules, one finding each, ranked by severity, then confidence (`confirmed`, `inferred`, `advisory`), then production code before tests, fixtures and examples. Each shows `file:line` (or, for a finding with no location, its message) and a one-line action (the recommendation, else the message). When the rule has more findings it says `(+N like it)` and names two more locations (`also: ... +N more (use --all)`). Info findings are never listed here.
4. **Other findings** (`Findings by rule` when nothing is above info): the rules "Fix first" does not show, so each rule is listed once, worst first, grouped by rule code (by title when a finding has no code) and severity. A rule with several findings prints its count and the first 3 locations, then `+N more (use --all)`; an info rule is one line (`[info] Potentially Unused Export x374 (--all lists them)`).
5. When the budget cuts the list, one closing line says how many rules and findings were left out and their severities (`+12 more rule(s), 240 finding(s) (120 warning, 120 info); --all lists everything, --max-lines <n> raises the limit`). Nothing is dropped without that line.

The severity key (what each severity costs in the score of `--report`) is printed with `--all` only; the default report ends with one line that says so. `--all` prints "Fix first", then every finding of every rule in full.

**Merged in the text report only.** One finding per cause: a circular import seen from each file of the cycle is listed once, as the cycle (`a.ts → b.ts → a.ts`), and the same rule at the same file and line reported by two guards is listed once. The summary then says `N duplicate finding(s) merged in this view`. `--json`, `--format html`, `csv`, `md` (and SARIF) keep every finding, and the counts in the summary are the unmerged ones.

`MURAQIB_ASCII=1` gives the same layout and the same number of lines with plain ASCII (`🔴` becomes `(critical)`, `→` becomes `->`).

#### Environment variables

| Variable | Effect |
|---|---|
| `GEMINI_API_KEY` (`GOOGLE_API_KEY` is the legacy name) | Key for the optional AI features |
| `MURAQIB_AI_MODEL` | Gemini model for every AI feature (`--ai-advisory`, `muraqib-agent --explain`, `--ai-fix`). When set it is the only model asked. `MURAQIB_AGENT_MODEL` is the older name and still works; `MURAQIB_AI_MODEL` wins when both are set. Without either, a 404 on the default moves on to a short fallback list (`src/ai/model-config.ts`, names unverified) |
| `MURAQIB_PM_TIMEOUT_MS` | Milliseconds a package-manager command of `muraqib resolve` may run before its process tree is killed and the files are restored. Default `300000` (5 minutes); a value that is not a positive integer is ignored |
| `MURAQIB_ASCII` | `1` replaces emoji and box-drawing characters with ASCII, `0` keeps them. Unset: ASCII is used on Windows when the output is piped or redirected (a legacy code page shows them as `?`). `--json`, `--format json` and `--format sarif` output is never changed |

`muraqib audit ./other-app` warns `Ignoring './other-app'; use -p <path> to choose the project` (stderr) instead of ignoring the path silently; the project is chosen only with `-p`.

On Windows `muraqib resolve` and the other scan-layer commands start `npm`, `yarn` or `pnpm` as `npm.cmd` (`src/utils/package-manager-command.ts`); before, the bare `npm` name failed with `ENOENT`.

#### Security scorecard (`--report` / `--format md`)

The Markdown report opens with a README-ready badge and an overall **0–100 score**, then breaks it down by severity (Critical, High, Medium, Low) and by domain (Security, Dependencies, Code Quality). Paste it into a README or write it to `$GITHUB_STEP_SUMMARY` in CI. The score is a pure function of the findings, so the same report always yields the same score:

- Starting from 100, each finding subtracts 25 (critical), 10 (high), 4 (medium) or 1 (low); the score never goes below 0. Informational findings are listed but not scored.
- **Hard cap:** any critical finding in production code limits the overall score to **59** (grade F), however little else is wrong.
- **Test-context cap:** findings in test context (tests, `e2e/`, seed data, fixtures, examples, docs; `isNonProductionPath`) are scored like any other, but together they can lower the score to **80** (grade B) at most, and a critical among them never triggers the 59 cap. If production findings alone already put the score under 80, test findings take nothing more off. The report says so when the limit applied (`TEST_CONTEXT_SCORE_FLOOR` in `src/core/scorecard.ts`). The limit is a project decision: it stops a pile of fixtures from failing a clean codebase, and it can hide real problems that live in those folders, which are still listed.
- Grades: A ≥ 90, B ≥ 80, C ≥ 70, D ≥ 60, F below 60.
- Guard `error` findings count as high and `warning` as medium; the scan layer's own five-level severity is used as reported. Findings from `security-guard`, scan findings in the `security` category count as Security; package, image and compatibility findings count as Dependencies; everything else counts as Code Quality.
- The report lists which modules were evaluated: modules that were not run do not affect the score, so run the full audit for a meaningful number. The score does not change the exit code.

The same logic is available programmatically as `calculateScorecard()` and `formatMarkdown()`.

Any of `--osv`, `--docker` or `--ai-advisory` switches on the scan layer; its findings are merged into the same report. The unified report includes `exitCode` and `modules.scan.scan`, which retains the scan policy, blocking decision and per-scanner coverage (`status`, scanned/skipped inputs and diagnostics). Text, HTML, CSV and interactive reports display these coverage details too. `-e prod` blocks medium scan findings even though their displayed severity stays `warning`; `build` blocks high and critical findings. A scanner failure takes precedence and returns exit code `3`. Agent module summaries also retain scan metadata; scanner failures set `ok: false`, `verdict: "fail"` and `exitCode: 3`. The OSV endpoint and timeout can be overridden with `OSV_API_URL` and `OSV_TIMEOUT` (ms).

### `hook`: catch secrets before they are committed

```bash
muraqib hook install              # pre-commit: scan the staged changes for secrets
muraqib hook install --pre-push   # also run the security audit before every push (opt-in)
muraqib hook uninstall            # remove Muraqib's blocks (--pre-push: only the pre-push one)
```

The hooks run whatever Muraqib git can find: the project's `node_modules/.bin/muraqib`, else a global `muraqib` on `PATH`. **Install it first** (`npm i -D @muraqib/core`): running `hook install` through `npx` alone writes the hooks but leaves nothing for them to run, and `install` warns you that secrets are not checked.

- **Only staged content is scanned.** The pre-commit hook reads `git diff --cached` and inspects just the lines the commit adds, so the working tree and secrets committed long ago never get in the way. It runs in well under a second and exits `1` (blocking the commit) only for credentials that are almost certainly real: live Stripe/GitHub/AWS/Slack/`sk-` tokens, private keys, real values in a staged `.env`, and so on. Weaker or public-by-design matches (publishable keys, JWTs, `password = "..."`) are printed as warnings and never block. Secrets are masked in the output.
- **False positive?** Add `muraqib-ignore-secret` to the line (`muraqib audit` in CI still fails on a critical secret on such a line, see [[guards]]), bypass once with `git commit --no-verify`, or set `MURAQIB_SKIP_HOOKS=1`.
- **Pre-push** (opt-in) runs the security audit: leaked or tracked secrets in env files (config-guard) plus the scan layer (OSV vulnerabilities, Docker, env validation). Critical/error security findings block the push; other config hygiene and warnings are only counted. If a scanner cannot finish (for example offline) and nothing else blocks, it warns and lets the push through.
- **Your existing hooks are safe.** Install never replaces a hook file: it adds one block between `# >>> muraqib <hook> >>>` and `# <<< muraqib <hook> <<<` markers (after the shebang, so a trailing `exec` cannot skip it), and uninstall removes exactly that block, restoring the file byte for byte. `core.hooksPath` is honoured, and with Husky the block goes into the editable `.husky/<hook>` file rather than the generated `.husky/_` stubs. A hook written in a non-shell language is left alone with a message.
- **A broken hook never traps you.** Only findings block. A missing Muraqib binary, an unreadable index or a crash prints a warning and lets the git operation continue. A missing binary's warning says what was not checked and how to fix it; hooks installed by an older version get that message when you run `hook install` again.

### `ai doctor`: check the Gemini setup

```bash
muraqib ai doctor
```

One `PASS` / `FAIL` / `SKIP` line each for: API key (`GEMINI_API_KEY`, or `GOOGLE_API_KEY`; the value is never printed), `@google/genai`, network, the models your key can use (`generateContent`), and one tiny test call. Exit `0` all passed, `1` a check failed, `2` usage error (for example `muraqib ai` without `doctor`). Details and the model discovery it relies on: [ai.md](ai.md#which-model-is-used-and-muraqib-ai-doctor).

### `resolve`

```bash
muraqib resolve            # run inside the project you want to resolve
muraqib -p ./my-app resolve
```

Builds a resolution plan from OSV evidence, shows it for approval, applies it, verifies the result and rolls back on failure. Put `-p` **before** `resolve`; `resolve` itself takes no other flags. In a project with several apps and no root `package.json` it names the apps to run it in.

"Clean Dependencies" is printed only when every OSV lookup succeeded and no vulnerable package was found. Otherwise, with or without a terminal:

| What happened | What `resolve` does | Exit code |
|---|---|---|
| The lookup failed (offline, timeout, blocked host) | Says that the dependencies could not be checked and why | `3`, like `audit --osv` |
| Some packages could not be checked | Names each one with the reason, then shows the plans for the others | Not changed by it (`0` when nothing else fails), like `audit --osv` |
| Split project, the lookup failed in at least one app | Names that app and the reason, and still lists the vulnerable apps | `3` |
| Vulnerable packages, but none it can change (indirect, or without a fixed version) | Says how many, and to run `muraqib audit --osv` | `0` |

The install and the verification commands run through `src/utils/run-manager.ts`. They time out after 5 minutes (`MURAQIB_PM_TIMEOUT_MS=<ms>` changes that); on a timeout or on Ctrl+C / SIGTERM the whole process tree is killed, `package.json` and the lockfile are restored from the snapshot taken before the change, and the command exits non-zero (`130` for Ctrl+C, `143` for SIGTERM, `1` for a failure). While the install runs, a "still running" line is printed every 15 seconds.

### `image` and `runtime`

```bash
muraqib image --image my-app:latest [--json]
muraqib runtime --container my-app [--json]
```

`image` requires the `trivy` binary and only scans images that already exist locally. `runtime` inspects the container read-only; it never starts, stops or modifies it.

### 🤖 AI agents and Agent v2

The `muraqib agent`, `context` and `tool-schema` commands are documented in [ai.md](ai.md). The separate `muraqib-agent` command (ranked plan, verified fixes, optional Gemini) is documented in [agent-v2.md](agent-v2.md).

### Interactive mode

In a terminal, `muraqib audit` shows a Clack spinner and a pass/fail summary. Add `-i` for the guided flow:

1. **What to audit**: pick categories (Full, Security, Performance & images, Configuration, Code health). Skipped when you pass `-m`.
2. **Security URL**: asked only when the security module is included; leave it empty to skip.
3. **Optional scans**: OSV, Docker, AI advisory (skipped when you pass `--osv`/`--docker`/`--ai-advisory`).
4. **Results**: a colour-coded overview, per-module issues with file, line and fix, and prioritised next steps.
5. **Follow-ups** (repeated until you pick *Finish*): recommended fixes (de-duplicated, most severe first), every issue, a paste-ready prompt for an AI assistant (ends with the `muraqib agent` re-check command), or save an HTML report.

The exit code is the same as in non-interactive runs (`1` on critical/error, `130` if you cancel). If `-i` is used where no terminal is available it prints a one-line note and runs normally. Interactive output is turned off automatically for `--json`/`--format`, `--output`, piped output and CI (`CI=true`), so machine-readable output is never polluted. Use `--no-interactive` to force it off.

### Exit codes

| Code | Meaning |
|------|---------|
| `0` | No blocking findings |
| `1` | Blocking findings: any finding at or above `--fail-on` (default `error`, so critical and error), or a scan flag that blocks |
| `2` | Usage error: an unknown option or command (`Unknown argument: --x` / `Unknown command: x` on stderr, no audit runs) or an invalid `--fail-on` value (`Invalid --fail-on 'x'. Expected one of: critical, error, warning, info.`). `muraqib-agent` uses `2` the same way. Also `2`: the running Node.js is outside the installed package's own `engines.node` (`bin/node-guard.js` reads it from the package's `package.json` and prints the range and the running version before anything else loads) |
| `3` | A scanner failed, so the result is not reliable (for `resolve`: the OSV lookup). Takes precedence over `1`, whatever `--fail-on` says |
| `130` | Interactive prompt cancelled by the user |

An option or command `muraqib` does not know is an error, not something to skip: `muraqib audit --fail-on-warnning` exits `2` with `Did you mean --fail-on-warning?`, so a typo in CI cannot leave the gate off. Options that take a value accept `--flag value` and `--flag=value`. `-h`/`--help` and `--version` are not affected, and an empty argument is ignored. Behavior change: a script that used to pass a wrong option and succeed now fails with `2`.

`muraqib ai doctor` has its own codes: `0` all checks passed, `1` a check failed, `2` usage error.
