/**
 * CLI help texts for the `audit` and `resolve` commands.
 */

export function printHelp(command: "audit" | "resolve" = "audit"): void {
  if (command === "resolve") {
    console.log(`
╔═══════════════════════════════════════════════════════════════╗
║              Muraqib Resolve - Dependency Resolution           ║
╚═══════════════════════════════════════════════════════════════╝

USAGE:
  muraqib [-p <path>] resolve [--osv]

DESCRIPTION:
  Build an evidence-based dependency resolution plan from OSV data, ask for
  approval, apply it, verify the result and roll back on failure.

OPTIONS:
  -p, --project <path>       Project root directory (default: cwd); place it before "resolve"
      --osv                  Accepted for parity with audit (resolve always uses OSV data)
  -h, --help                 Show this help message

EXAMPLES:
  muraqib resolve
  muraqib -p ./my-app resolve

For more information, visit: https://github.com/Muraqib-Core/muraqib
`);
  } else {
    console.log(`
╔═══════════════════════════════════════════════════════════════╗
║                  Muraqib Core CLI - Help                      ║
╚═══════════════════════════════════════════════════════════════╝

USAGE:
  muraqib [command] [options]

COMMANDS:
  audit                      Run full audit (default)
  resolve                    Resolve dependency conflicts
  agent                      Audit and print a deterministic JSON report for AI agents
  context                    Print Muraqib's capabilities as JSON (agent system context)
  tool-schema                Print tool definitions (MCP / tool-use compatible) as JSON
  image --image <name>       Trivy scan of a local Docker image
  runtime --container <name> Read-only inspection of a running container
  ai doctor                  Check the AI setup: key, @google/genai, network, usable models, test call (exit 0 ok, 1 failed, 2 usage)
  hook install|uninstall     Manage git hooks: pre-commit secret scan, opt-in pre-push audit (--pre-push)

OPTIONS:
  -p, --project <path>       Project root directory (default: cwd)
  -f, --format <format>      Output format: json|text|html|csv|md|sarif (default: text)
  -o, --output <path>        Output file path (default: stdout)
  -v, --verbose              Enable verbose logging
  -m, --modules <list>       Specific modules to run (comma-separated)
      --skip-modules <list>  Modules to leave out, e.g. secret-guard,env-docs-guard (comma-separated)
      --fail-on <level>      Exit 1 on findings at or above critical|error|warning|info (default: error)
      --fail-on-warning      Same as --fail-on warning
      --baseline <file>      Hide the findings this file already accepts; only new findings fail the run
      --update-baseline      Record the current findings as the baseline (default file: .muraqib-baseline.json)
      --prune                With --baseline: remove the accepted findings that no longer occur from the file (adds nothing)
      --no-ignore            Disregard .muraqibignore and muraqib-ignore-secret
      --workspaces           Also check the nested packages of a monorepo (package.json, tsconfig.json, .env, lock file)
      --osv                  Enable OSV vulnerability scanning
      -e, --env <build|prod> Blocking policy mode for the scan layer (implies the scan layer)
      --engine <name>        Env validation engine: custom, zod, valibot, arktype (implies the scan layer)
      --docker               Enable Docker discovery
      --ai-advisory          Enable AI-powered advisory
      --all                  Text report without limits: every rule, location and finding in full
      --max-lines <n>        Line budget of the text report before its footer (default 60, minimum 10)
  -q, --quiet                Text report: only critical and error findings, then one summary line
      --docker-native        Use the local Docker daemon for image checks
      --json                 Shorthand for --format json
      --report               Shorthand for --format md (security scorecard & compliance report)
  -i, --interactive          Guided mode: pick what to audit, view a colour-coded report (TTY only)
      --no-interactive       Disable the spinner/prompts even in a terminal
      --max-issues <n>       Cap issues returned by the agent command
  -h, --help                 Show this help message
      --version              Show version information

EXAMPLES:
  # Run full audit
  muraqib

  # Generate HTML report
  muraqib audit --format html --output report.html

  # JSON output for CI/CD
  muraqib audit --format json --project ./src

  # Markdown scorecard for a GitHub CI step summary
  muraqib audit --report --output "$GITHUB_STEP_SUMMARY"

  # Run specific modules
  muraqib audit --modules memory-guard,security-guard

  # Adopt Muraqib on an existing project: accept today's findings, fail only on new ones
  muraqib audit --update-baseline
  muraqib audit --baseline .muraqib-baseline.json

  # Add OSV vulnerability scanning to the audit
  muraqib audit --osv

  # Find out why --ai-advisory does not work (never prints the key)
  muraqib ai doctor

  # Block commits that stage secrets (add --pre-push for the heavier audit before pushing)
  muraqib hook install

FORMATS:
  text   - Human-readable terminal output (default)
  json   - JSON format for programmatic processing
  html   - Interactive HTML report
  csv    - Spreadsheet-compatible format
  md     - Markdown security scorecard (0-100 score, README badge, CI step summary)
  sarif  - SARIF 2.1.0 for code-scanning tools

VS Code extension: code --install-extension muraqib-core.muraqib-vscode

For more information, visit: https://github.com/Muraqib-Core/muraqib
`);
  }
}
