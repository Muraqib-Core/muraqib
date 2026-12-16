<div align="center">

<img src="docs/assets/hero.svg" alt="Muraqib (مراقب): the guardian for your dev environment" width="100%">

<br>

**Unified Developer Environment Guardian &amp; Performance Auditor**

Comprehensive audit framework for Node.js/TypeScript projects. It finds security vulnerabilities,
performance issues, architecture violations and configuration problems, and tells you how to fix them.

<!-- AUTO:badges:start -->
[![TypeScript](https://img.shields.io/badge/TypeScript-6.x-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-20.12+-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Vitest](https://img.shields.io/badge/Vitest-5.x-729B1B?logo=vitest&logoColor=white)](https://vitest.dev)
[![CI/CD](https://img.shields.io/github/actions/workflow/status/Muraqib-Core/muraqib/ci.yml?branch=main&label=CI%2FCD&logo=github)](https://github.com/Muraqib-Core/muraqib/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-ISC-yellow.svg)](LICENSE)
<!-- AUTO:badges:end -->


<br>

[🚀 Quick start](#-quick-start) &nbsp;·&nbsp; [🎬 Video](#-see-it-in-action) &nbsp;·&nbsp; [🔎 Key features](#-key-features) &nbsp;·&nbsp; [🔌 Workflow](#-fits-where-you-work) &nbsp;·&nbsp; [📟 CLI](docs/cli.md) &nbsp;·&nbsp; [📖 Docs](#-documentation) &nbsp;·&nbsp; [🌙 العربية](#arabic)

</div>


<p align="center"><img src="docs/assets/divider.svg" width="100%" alt=""></p>

## 🎬 See it in action

<p align="center">
  <a href="docs/assets/muraqib-promo.mp4" title="Watch the full video">
    <img src="docs/assets/promo-trailer.gif" width="860" alt="Muraqib promo, sped up: AI writes code fast, but who is watching? Muraqib audits the project, covers security, performance, architecture and agent-ready reports, and fits Write, Commit, Review, Ship.">
  </a>
</p>

<p align="center">
  <a href="docs/assets/muraqib-promo.mp4"><b>▶ Watch the full 65-second video</b></a> <sub>(1080p, no sound needed)</sub>
</p>

<!--
  Want the video to play right here, inline, with controls? GitHub only does that for files
  uploaded through its own editor. Edit this README on github.com, drag docs/assets/muraqib-promo.mp4
  into the editor, and GitHub inserts a https://github.com/user-attachments/assets/... link on its own
  line. Paste that line in place of the GIF block above.
-->

<p align="center"><img src="docs/assets/divider.svg" width="100%" alt=""></p>


## 🧭 Why Muraqib

<p align="center">
  <img src="docs/assets/problem.svg" width="100%" alt="AI writes code. Fast. But who is watching? A code editor shows a hard-coded secret, an SQL injection and a floating promise flagged in red.">
</p>

AI assistants write code in seconds. They also hard-code a key, concatenate a query, or forget an `await`, and the
code still runs. **Muraqib** (Arabic *مراقب*, "the one who watches") is the second pair of eyes: it audits your project and
reports what an assistant, or a tired human, missed, in a form both people and tools can act on.

| Principle | In practice |
|-----------|-------------|
| 🤝 **Complementary** | Built to sit beside AI coding tools and check their output, not to replace them. |
| 🎯 **Actionable** | Every finding carries a severity, a file and line, and a recommended fix. |
| 🤖 **Machine-readable** | The agent report is versioned JSON with stable issue ids, so an agent can confirm a fix by re-running. |
| 🛟 **Safe by design** | Git hooks fail open and never trap a commit; secrets are masked in output and redacted before any AI request. |

<p align="center"><img src="docs/assets/divider.svg" width="100%" alt=""></p>


## 🚀 Quick start

```bash
npm i -D @muraqib/core && npx muraqib audit   # install, then audit the current project
npx muraqib audit -i                          # guided, interactive mode
```

No install? Run it once with `npx -p @muraqib/core muraqib audit`. The `-p` is required: the package has two commands (`muraqib` and `muraqib-agent`), so `npx` cannot choose which one to run.

<p align="center">
  <img src="docs/assets/terminal.svg" width="100%" alt="Terminal running muraqib audit: eight guards report one by one, ending with 0 critical, 5 warnings, 4 info and exit code 0.">
</p>

> Illustrative output (a real run of `muraqib audit` on this repository). Install, flags and CI setup are in [Installation](docs/install.md), [CLI usage](docs/cli.md) and [CI/CD](docs/ci.md).

In CI, pass `--no-interactive`
(and `--fail-on-warning` when warnings should block the build). Details, optional peer dependencies and local
development are in [docs/install.md](docs/install.md) and [docs/development.md](docs/development.md).

**Fix what it finds, in one command.** `muraqib-agent run` audits, verifies the fixes on a temporary copy, asks once, applies them on a new git branch, audits the real project again and writes a report. Nothing is committed or pushed.

```bash
muraqib-agent run --dry-run   # see what would be fixed; nothing is written to the project
muraqib-agent run             # ask once, then apply on a new branch (clean git tree needed)
muraqib-agent run --yes       # CI: no question
```

Review with `git status && git diff`, keep with `git add -A && git commit`, undo with `git restore . && git clean -fd && git switch <previous branch>`. Exit codes: 0 completed, 1 error or a new issue appeared, 2 usage error. Details in [Agent v2](docs/agent-v2.md).

<p align="center"><img src="docs/assets/divider.svg" width="100%" alt=""></p>

## 🔎 Key features

<p align="center">
  <img src="docs/assets/pillars.svg" width="100%" alt="Four pillars: Security, Performance, Architecture and Agent-ready.">
</p>

- 🔐 **Security:** injection prevention, secret detection, auth/crypto validation, security header analysis.
- ⚡ **Performance:** memory, bundle budget (14 KB default), network latency, dead code, dependencies, async patterns, caching, images, render blocking, HTTP/2.
- 🏗️ **Architecture:** configuration validation, Docker best practices, compatibility checking, AI-powered recommendations.
- 🤖 **AI integration:** AI-complementary checks, advanced secret detection, intelligent fix suggestions, agent-ready JSON reports ([AI agents](docs/ai.md), [Agent v2](docs/agent-v2.md)).

The full list of checks and the guard architecture are in [docs/guards.md](docs/guards.md).

<p align="center"><img src="docs/assets/divider.svg" width="100%" alt=""></p>

## 🔌 Fits where you work

<p align="center">
  <img src="docs/assets/pipeline.svg" width="100%" alt="Write, Commit, Review, Ship: muraqib agent, muraqib hook install, muraqib audit --report, exit code 0.">
</p>

| Stage | Command | What happens |
|-------|---------|--------------|
| **Write** | `muraqib agent -p . --osv` | Your assistant gets a deterministic JSON report: issues sorted by severity, stable ids, no timestamps. |
| **Commit** | `muraqib hook install` | The pre-commit hook scans only the lines you stage and blocks credentials that are almost certainly real. |
| **Review** | `muraqib audit --report -o "$GITHUB_STEP_SUMMARY"` | A Markdown scorecard lands in the CI job summary; add `--fail-on-warning` to gate on warnings. |
| **Ship** | `muraqib audit --no-interactive` | Exit code `0` means nothing blocks the build; `1` means blocking findings; `3` means a scanner failed. |

```yaml
# .github/workflows/audit.yml (excerpt)
- name: Muraqib audit
  run: npx -p @muraqib/core muraqib audit --no-interactive --report -o "$GITHUB_STEP_SUMMARY"
```

Prefer the editor? The [VS Code extension](extension/README.md) runs the same engine, fills the **Problems** panel and
shows a status-bar counter. It never edits your code.

`muraqib audit --report` turns findings into a single **0–100 score** with a grade; the method is under
[Security scorecard](docs/cli.md#security-scorecard---report----format-md). More in [docs/ci.md](docs/ci.md).

<p align="center"><img src="docs/assets/divider.svg" width="100%" alt=""></p>

<a id="arabic"></a>

<details>
<summary><b>🌙 بالعربية: ما هو مراقب؟</b></summary>

<br>

<div dir="rtl" align="right">

**مراقب** هو حارس بيئة التطوير. الذكاء الاصطناعي يكتب الشيفرة بسرعة، فمن يراجعها؟
مراقب أداة تدقيق لمشاريع Node.js وTypeScript، تفحص مشروعك وتخبرك بما فاتك وكيف تصلحه:

- 🔐 **الأمان:** الأسرار المكتوبة داخل الشيفرة، وحقن SQL وXSS، والمصادقة والتشفير، وترويسات HTTP الأمنية.
- ⚡ **الأداء:** الذاكرة، وحجم الحزمة، والأنماط غير المتزامنة، والشيفرة الميتة، وزمن الاستجابة.
- 🏗️ **البنية:** الإعدادات، وDocker، والتبعيات، والتوافق، والتحقق من متغيرات البيئة.
- 🤖 **جاهز للوكلاء:** تقارير JSON ومخططات أدوات تستطيع أدوات الذكاء الاصطناعي قراءتها.

يعمل في الطرفية، وفي خطافات Git قبل الإيداع، وفي أنظمة التكامل المستمر، وداخل VS Code.

</div>

```bash
npm i -D @muraqib/core && npx muraqib audit
```

<div dir="rtl" align="right">

**ثق بالشيفرة. وتحقّق منها على أي حال.**

</div>

</details>

<p align="center"><img src="docs/assets/divider.svg" width="100%" alt=""></p>

## 🖥️ Supported platforms

- **Node.js and npm:** Node >= 20.12 and npm >= 9.
- **Linux:** tested in CI on Node 20.12 and Node 22.
- **Windows:** the agent (`muraqib-agent`) test suite runs in CI on Windows, and Windows path handling has dedicated tests. The full suite is not run there.
- **macOS:** expected to work, not tested.
- **Git** is required for the hooks and for the checks of git-tracked files.
- **Project types:** Node, TypeScript and JavaScript backends, libraries and CLIs, React web apps and Next.js. React Native and Expo code is scanned as JS/TS, but mobile-specific files (`android/`, `ios/`, plist, gradle, `google-services.json`) are not. Vue, Svelte and Angular templates and other languages are not covered.

## 📏 Scale

Measured offline with the default `muraqib audit` (no `--osv`, no `--docker`), on a 4-core machine without `node_modules`, median of 3 runs (2 for the largest project). Source files are the files the audit reads: `.ts`, `.tsx`, `.js` and `.jsx`, without tests, `node_modules`, build output and generated files.

| Source files | Example project | `audit` time | Peak memory | Verdict | `muraqib-agent fix --dry-run` |
|---:|---|---:|---:|---|---|
| 52 | ky | 0.5 s | 116 MB | comfortable | 0.7 s - recommended |
| 129 | swr | 0.6 s | 116 MB | comfortable | - recommended |
| 310 | zod | 1.7 s | 159 MB | comfortable | 3 s - recommended |
| 1,800 | grafana | 5.9 s | 246 MB | acceptable | - |
| 1,867 | tanstack/query | 2.8 s | 179 MB | acceptable | 9 s - recommended |
| 4,502 | cal.com | 7.8 s | 259 MB | acceptable | **about 19 minutes** - not recommended |
| 15,180 | n8n | 52 s | 1.3 GB | slow | not tried: every round is a 52 s audit |

- `audit` time grows a little faster than the file count above about 4,000 files. Since this release the dead-code check no longer scans every file for every export, which took n8n from 126 s to 52 s (that check alone: 108 s to 13 s).
- `fix` audits the project again before and after **every** fix, so its time is roughly (audit time x number of fixes). Use it on small and medium projects (up to about 2,000 source files; above that it prints a notice) or limit it with `--max-fixes <n>`. The `fix` figures were measured before this release.
- Files the audit cannot analyse (over 1 MB, a line over 2,000 characters, unreadable, not UTF-8 text) are counted in the report: `N file(s) skipped (over 1 MB: a, unreadable: b)`, and as `skipped` in the JSON report. Nothing is printed when no file was skipped.
- Modules whose rules do not read some of your source files say so: on a plain JavaScript project `async-guard` and `dead-code-guard` read `.ts`, `.tsx`, `.mts`, `.cts` and `.jsx` only, so the report prints `N .js file(s) not analysed by async-guard, dead-code-guard` (also as `notAnalysed` in the JSON and agent reports). It is information, not an issue: counts and the exit code do not change, and an `ok` module with this line has not looked at those files.

## ⚠️ Known limits

- The async and dead-code rules read `.ts`, `.tsx`, `.mts`, `.cts` and `.jsx`; `.js`, `.mjs` and `.cjs` are not scanned by them yet, and `DEPRECATED_API` stays `.ts` only. Outside `.ts` their findings are warnings.
- `muraqib-agent fix` verification ignores `memory-guard` and `network-latency-guard` findings (they measure the machine, not the code) when it checks that a fix introduced nothing new; a fix that made your memory worse would not be caught by it. Static guards are compared strictly.
- The audit can report a plain-word value assigned to a password-like key (`RESET_PASSWORD: 'reset-password'`, `password: 'String'`) as a hardcoded secret: a known false positive of the secret rules. `muraqib-agent fix` does not move such a value to `process.env`: when it is only letters and separators with no digit and no inner capital, a type name (`String`, `Number`), or equal to or containing its own key name, `plan` says why and leaves it manual. Known token formats (Stripe, GitHub, AWS, Google, Slack, JWT, PEM) and strong passwords are not screened. A plain word that is a real password is left manual too, so decide by hand.
- `muraqib-agent fix` repairs `ASYNC_THEN_WITHOUT_CATCH` only for a chain that is a statement of its own (`fetch(url).then(a).then(b);`). It appends a `.catch()` that **logs** the error with `console.error`; it does not retry, rethrow or report the error anywhere else, so check that a log line is the handling you want. It leaves a returned, awaited, assigned or argument chain, a chain inside a ternary or a logical expression, an arrow-function body, a chain whose callback calls `done`, `next`, `resolve` and the like, and a chain that already has a `.catch()` or a two-argument `.then()` alone, and `plan` names the reason. In a script or CLI the logged error no longer ends the program with an error code.
- `muraqib-agent fix` adds an exposed `.env` file to `.gitignore` only when git does not track it (decided on your real project, not on the verification copy, which has no `.git`). A tracked file, a `!.env` negation or a folder without git stays manual: adding a tracked file to `.gitignore` would not untrack it, so run `git rm --cached <file>` yourself and rotate the secrets (they stay in history). Only a `.env`-style file in the project root is handled; the audit still reports `CONFIG_TRACKED_ENV_FILE` (tracked, no secret-looking values) as manual.
- `muraqib-agent fix` does not move a secret that sits in client-side code (a React, Vue, Svelte or Angular file, a `"use client"` file, a `frontend`, `client`, `web`, `public`, `mobile`, `ios` or `android` folder, or code that uses `window`, `document`, `localStorage` or `import.meta.env`). An environment variable cannot protect a key that ships to a browser or an app: `plan` marks it manual and says to move the call behind a server or API route and rotate the key. The test is deliberately generous: when a file might run in a browser it counts, so a server file that imports React for server rendering or checks `typeof window` also stays manual.
- A name that appears only in JSX text still counts as a consumer of an export (`UNUSED_EXPORT`).
- React checks are deliberately few: `react-guard` finds an `async` effect callback (`REACT_ASYNC_EFFECT`), and `secret-guard` finds secret-named `NEXT_PUBLIC_*` / `VITE_*` / `REACT_APP_*` variables. **Not detected:** `dangerouslySetInnerHTML` with a dynamic value, `async` JSX handlers without `try`/`catch`, stale closures and missing hook dependencies, `target="_blank"` without `rel`, and tokens in `localStorage`. An async function passed by name (`useEffect(load, [])`) is not seen either.
- `REACT_PUBLIC_ENV_SECRET` reads the `.env*` files of the project root only: nested files such as `apps/web/.env` are not scanned (reads of such a variable in source are still reported).
- `async-guard` still works line by line: on a single file with tens of thousands of lines it slows down more than linearly (`following()` and `nextWindow` copy the rest of the file for every line). It is not a problem at normal file sizes.
- `REACT_ASYNC_EFFECT` was verified on synthetic fixtures only: none of the 14 public projects tried had one.
- `security-patterns-guard` is a lexical check, not a data-flow analysis. **Not detected:** a value that reaches `eval`, a shell command or a SQL statement through a function parameter, another function or another file (a service method `find(name)` that interpolates `name` is not reported, the handler that reads `req.query.name` is); SQL built into a variable and passed later; `new Function`, `vm`, `execa` and `shelljs`; weak hashes (`md5`, `sha1`), `Math.random()` for tokens and `createCipher`; CORS, cookie flags, helmet, open redirects and path traversal; a hardcoded secret that is long and random (`secret-guard` reports it). It reads `.js`, `.mjs` and `.cjs` as well as the TypeScript extensions, and skips tests, `integration/`, `scripts/`, vendored files over 200,000 characters and a `.js` next to a `.ts` of the same name. Silence it with `muraqib-ignore-security` or `--skip-modules security-patterns-guard`.
- The `SEC_*` rules were tried on 23 public projects (Express, Fastify, Nest, Hono, Next.js examples, ORMs, tutorial apps and four intentionally vulnerable apps): 26 findings, none a false positive, but 21 come from the four intentionally vulnerable apps and the other 5 are weak secrets in tutorial and sample apps, so the sample says little about how often they fire in ordinary code. `SEC_TLS_DISABLED` found nothing in them (the places that set `rejectUnauthorized: false` there are tests or explicit opt-ins) and rests on synthetic fixtures. `SEC_SQL_CONCAT` first reported every non-constant interpolation, which flagged 41 of 56 findings in database libraries (TypeORM, Sequelize, Strapi); it now requires request input.

## 📖 Documentation

> Facts such as versions, guards, CLI flags, scripts and workflows are **generated** from the source (`npm run docs:generate`). Blocks marked `<!-- AUTO:... -->` and `docs/REFERENCE.md` must not be edited by hand.

- [docs/install.md](docs/install.md) - Install from npm, optional peer dependencies
- [docs/cli.md](docs/cli.md) - CLI commands, options, scorecard, hooks, interactive mode, exit codes
- [docs/ai.md](docs/ai.md) - Using Muraqib from AI agents (Claude Code, Cursor, MCP clients)
- [docs/agent-v2.md](docs/agent-v2.md) - Agent v2: ranked plan, verified fixes, optional Gemini
- [docs/guards.md](docs/guards.md) - What it checks, BaseGuard architecture, built-in guards, API
- [docs/ci.md](docs/ci.md) - Workflow integration and the CI/CD pipeline
- [docs/development.md](docs/development.md) - Local development, scripts, tests, project structure, contributing
- [docs/webview.md](docs/webview.md) - Documentation web view
- [ARCHITECTURE.md](ARCHITECTURE.md) - Detailed architecture guide
- [API.md](API.md) - Complete API reference
- [docs/REFERENCE.md](docs/REFERENCE.md) - Generated reference (guards, public API, CLI, scripts, workflows)
- [CONTRIBUTING.md](CONTRIBUTING.md) - Contribution guidelines
- [CHANGELOG.md](CHANGELOG.md) - Version history

## 📄 License
ISC © [Aya Almadhon](https://github.com/Ayaalmadhon2004) & [Jenan](https://github.com/Jenan04)

## 💛 Acknowledgments
Built as an **AI-complementary DevTool** to enhance AI-generated code quality, security, and performance.

**Key Features:**
- ✅ Catches issues AI models may miss
- ✅ Provides structured, actionable recommendations
- ✅ Integrates with CI/CD pipelines
- ✅ TypeScript-first for type safety
- ✅ Extensible through custom guards

<p align="center">
  <a href="https://github.com/Muraqib-Core/muraqib"><img src="docs/assets/footer.svg" width="100%" alt="Trust the code. Check it anyway. npx muraqib audit"></a>
</p>
