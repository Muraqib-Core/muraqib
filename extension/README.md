# Muraqib for VS Code

Run security, performance, dependency, Docker and configuration audits on your project from inside VS Code, and see the results where you already work: the **Problems** panel, a status bar counter, and a report that groups issues by severity and by module. The report supports Arabic and right-to-left layouts.

Muraqib is built to catch the mistakes that AI-generated code tends to leave behind: hardcoded secrets, missing `await`, environment variables that are used but never documented, risky configuration, and vulnerable dependencies.

![Muraqib audit report on the demo project: 1 critical, 4 errors, 6 warnings and 3 info](https://raw.githubusercontent.com/Muraqib-Core/muraqib/main/docs/assets/extension-report-en.png)

## Watch Muraqib in action

[![Muraqib promo highlights. Select to watch the two-minute video with sound.](https://raw.githubusercontent.com/Muraqib-Core/muraqib/main/docs/assets/promo-trailer.gif)](https://github.com/Muraqib-Core/muraqib/blob/main/docs/assets/muraqib-promo.mp4)

[▶ Watch the two-minute video (with sound)](https://github.com/Muraqib-Core/muraqib/blob/main/docs/assets/muraqib-promo.mp4)

## Get started

1. Install **Muraqib** from the Extensions view (or run `ext install muraqib-core.muraqib-vscode`).
2. Open a project folder and trust the workspace when VS Code asks.
3. Click the Muraqib icon in the Activity Bar and press **Run Audit** (or run **Muraqib: Run Audit** from the Command Palette).

The audit opens a report, fills the Problems panel with findings you can click to jump to the code, and shows a counter in the status bar. Click the status bar item to reopen the last report.

## What it checks

A default run has 11 modules:

| Module | Looks for |
| --- | --- |
| `secret-guard` | Hardcoded secrets |
| `async-guard` | Floating promises, missing `await`, callback hell |
| `security-patterns-guard` | `eval`, shell and SQL built from request input, disabled TLS, SSRF, open redirect, XSS, weak password handling and more |
| `dependency-guard` | Circular imports, duplicate and outdated packages, deprecated APIs |
| `compatibility-guard` | Node engine ranges, end-of-life runtimes, peer dependencies |
| `config-guard` | Missing or unsafe configuration |
| `env-docs-guard` | Variables read in code but missing from `.env.example` |
| `docker-guard` | Dockerfile, compose and `.dockerignore` rules |
| `dead-code-guard` | Empty functions, unreachable branches, unused exports |
| `react-guard` | `async` callback given to `useEffect` |
| `image-guard` | Oversized images and non-optimal formats |

`.muraqibignore` and the `muraqib-ignore-*` comments work here as in the command line tool. Baseline files and the 0-100 scorecard are command line features; the extension does not use them.

In an Arabic VS Code the report is right-to-left (finding texts stay in English):

![The same report with Arabic headings and a right-to-left layout](https://raw.githubusercontent.com/Muraqib-Core/muraqib/main/docs/assets/extension-report-ar.png)

## Commands

| Command | What it does |
| --- | --- |
| `Muraqib: Run Audit` | Audits the workspace folder, opens the report, fills the Problems panel and the status bar. |
| `Muraqib: Show Documentation` | Opens the Muraqib documentation page (offline, no network). |
| `Muraqib: Show Last Report` | Re-opens the most recent report. |

A failing verdict, or an audit that could not run reliably, is shown in the report and status bar rather than as an error popup.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `muraqib.runOnOpen` | `false` | Run an audit when a folder is opened. |
| `muraqib.modules` | `[]` | Only run modules whose name contains one of these strings (`security`, `memory`, `docker`, ...). Empty runs everything. |
| `muraqib.skipModules` | `[]` | Leave out modules whose name contains one of these strings. |
| `muraqib.osv` | `false` | Run the extra scan layer: dependency vulnerabilities (contacts the OSV service), compatibility, env files and Dockerfiles. |
| `muraqib.docker` | `false` | Runs the same scan layer, so it also contacts the OSV service. Dockerfile rules already run without it. |
| `muraqib.securityUrl` | `""` | `http(s)` URL of a running service to check its HTTP security headers. Empty skips the check. |
| `muraqib.failOnWarning` | `false` | Treat warnings as a failing verdict (same as `muraqib.failOn: "warning"`). |
| `muraqib.failOn` | `"error"` | Lowest severity that gives a failing verdict: `critical`, `error`, `warning` or `info`. With `failOnWarning` the stricter applies. `info` is not recommended. |
| `muraqib.maxIssues` | `500` | Cap on returned issues; `0` means no limit. |

## Privacy and safety

- **Your code stays on your machine.** Audits run locally. The only network requests are the ones you turn on: `muraqib.osv` or `muraqib.docker` contacts the OSV vulnerability service, and `muraqib.securityUrl` contacts the URL you give it.
- **No AI service is contacted.** The AI advisory option of the Muraqib engine is deliberately not exposed in this extension.
- **It never edits your code.** The extension only reads files and reports findings.
- **Trusted, local workspaces only.** Muraqib reads project files, so it does not run in untrusted or virtual workspaces.
- The report view has a strict Content-Security-Policy (no network, no remote resources), and "open file at line" only opens existing files inside your workspace.

## Requirements

VS Code 1.85 or newer, and a local project folder.

## More

- Source, issues and the command line tool: https://github.com/Muraqib-Core/muraqib
- Changes: see the [changelog](CHANGELOG.md).
- Contributing to the extension: [DEVELOPMENT.md](https://github.com/Muraqib-Core/muraqib/blob/main/extension/DEVELOPMENT.md).

## License

ISC, see [LICENSE](LICENSE).
