# muraqib-mcp

An MCP server that lets an AI assistant audit a project with Muraqib and check its own fixes. Not published yet.

## Try it

```bash
cd mcp
npm ci
npm run build
claude mcp add muraqib -- node /absolute/path/to/muraqib/mcp/dist/index.js --project /absolute/path/to/your/project
```

Then ask: "Audit this project with muraqib, fix the errors, then verify."

## Tools

| Tool | What it does |
| --- | --- |
| `muraqib_context` | What Muraqib checks and what the severities mean |
| `muraqib_audit` | Findings, a page at a time. The first run of a path is the baseline |
| `muraqib_verify` | Compares with the baseline: `fixed`, `introduced`, `remaining`, `hidden`, `fileRemoved`, `unverified` |

## Limits

- Read-only, one project (`--project`), stdio only. Nothing is written to disk; the baseline is lost when the server stops.
- `osv: true` is the only network use.
- Not offered, although the agent API has them: another project root, URL checks, Gemini advice, Docker scan.
- It runs the published `@muraqib/core` 1.9.1, which can be behind the code in this repository.
- `muraqib_verify` cannot tell a real fix from code rewritten so that no rule recognises it. Run the tests and read the diff.
- Ignore comments are read from the audited folder except `node_modules`, `dist`, `build` and `coverage`.
