---
name: hostile-input
description: Use when reviewing or changing code that reads, runs, edits or sends anything from the audited project.
---

# The audited project is hostile

Check each rule against every entry point: CLI, `muraqib-agent`, git hooks, extension, GitHub Action.

| Rule | Look for |
|---|---|
| Never run the project's code during an audit | `import(`, `require(`, `createRequire`, config files loaded as code |
| Never start a program from the project folder | `spawn`, `exec`, `execFile` with a bare name; git settings that run programs |
| Never read or write outside the project | symlinks, `..`, `readFile`/`writeFile` without `shared/fs-safe` |
| Never hang | regexes with nested or adjacent repetition, unbounded recursion, huge files |
| Never leak a secret | reports, SARIF, webview, logs, AI payloads, child process `env` |
| Never trust text in output | terminal escape codes, HTML and Markdown injection |

Prove each finding with a small fixture in a temporary folder. Never use a real key.
