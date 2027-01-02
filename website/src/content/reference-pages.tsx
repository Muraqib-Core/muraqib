/**
 * Reference pages. Sources: docs/cli.md, `muraqib --help` and runs of @muraqib/core 1.12.0. The option tables hold
 * every option of that help text; real-examples.ts has its list (HELP_OPTIONS), and a missing one fails the build.
 */
import { Callout, Code, CodeBlock, DataTable, Example } from "../components/blocks";
import { HELP_OPTIONS } from "./real-examples";
import type { DocPage } from "./types";

type HelpOption = (typeof HELP_OPTIONS)[number];

interface OptionGroup {
  readonly id: string;
  readonly title: string;
  readonly options: readonly (readonly [HelpOption, string])[];
}

const OPTION_GROUPS = [
  {
    id: "options-scope",
    title: "What to check",
    options: [
      ["-p, --project <path>", "Project folder. Default: the current folder."],
      ["-m, --modules <list>", "Run only these modules, separated by commas."],
      ["--skip-modules <list>", "Leave these modules out."],
      ["--workspaces", "Monorepo: also check the settings and lock files of the nested packages."],
      ["--no-ignore", "Turn off .muraqibignore and muraqib-ignore-secret."],
    ],
  },
  {
    id: "options-gate",
    title: "When to fail",
    options: [
      ["--fail-on <level>", "Exit 1 at this level or above: critical, error (default), warning or info."],
      ["--fail-on-warning", "Same as --fail-on warning."],
      ["--baseline <file>", "Hide the findings in this file. Only new ones can fail the run."],
      ["--update-baseline", "Save the current findings as the baseline."],
      ["--prune", "With --baseline: remove findings that no longer occur from the file."],
    ],
  },
  {
    id: "options-output",
    title: "Output",
    options: [
      ["-f, --format <format>", "json, text (default), html, csv, md or sarif."],
      ["-o, --output <path>", "Write the report to a file."],
      ["--json", "Same as --format json."],
      ["--report", "Same as --format md."],
      ["--all", "Text report: show every finding in full."],
      ["--max-lines <n>", "Text report: line limit before the footer. Default 60, minimum 10."],
      ["-q, --quiet", "Text report: only critical and error findings, then one summary line."],
      ["--max-issues <n>", "muraqib agent only: limit the number of issues."],
      ["-v, --verbose", "Print more about the run."],
      ["-i, --interactive", "Guided mode in a terminal."],
      ["--no-interactive", "No spinner and no prompts."],
    ],
  },
  {
    id: "options-scan",
    title: "Scan layer (needs network)",
    options: [
      ["--osv", "Check dependencies for known vulnerabilities in the OSV database."],
      ["--docker", "Check the project's Docker configuration."],
      ["--docker-native", "With the scan layer: use the local Docker daemon for image checks."],
      ["-e, --env <build|prod>", "Which scan findings fail the run: build stops on critical and high, prod on medium too."],
      ["--engine <name>", "Env validation engine: custom, zod, valibot or arktype."],
      ["--ai-advisory", "Add advice from Gemini. Needs an API key."],
    ],
  },
  {
    id: "options-help",
    title: "Help",
    options: [
      ["-h, --help", "Show the help text."],
      ["--version", "Show the version."],
    ],
  },
] as const satisfies readonly OptionGroup[];

/** Fails the build, naming the option, when the help text has one that no table lists. */
type Listed = (typeof OPTION_GROUPS)[number]["options"][number][0];
const UNLISTED: Record<Exclude<HelpOption, Listed>, never> = {};
void UNLISTED;

export const REFERENCE_PAGES: readonly DocPage[] = [
  {
    id: "report-formats",
    group: "Reference",
    title: "Report formats",
    description: "Six formats for the same findings, and how to save them.",
    sections: [
      {
        id: "choose-a-format",
        title: "Choose a format",
        keywords: "--format text json html sarif markdown md csv --report --json",
        body: (
          <DataTable
            head={["Option", "Use it for"]}
            rows={[
              [<Code>--format text</Code>, "Reading in the terminal. This is the default."],
              [<Code>--json</Code>, "Scripts and other tools."],
              [<Code>--format html</Code>, "A page to open in a browser or to print."],
              [<Code>--format sarif</Code>, "Code-scanning tools that read SARIF 2.1.0."],
              [<Code>--report</Code>, <>A Markdown <a href="#severity">scorecard</a> for a README or a CI summary.</>],
              [<Code>--format csv</Code>, "A spreadsheet."],
            ]}
          />
        ),
      },
      {
        id: "save-to-a-file",
        title: "Save to a file",
        keywords: "--output -o report.html",
        body: (
          <>
            <p>
              Add <Code>-o</Code> (or <Code>--output</Code>). Missing folders are created, and the exit code stays the same.
            </p>
            <CodeBlock code={"npx -p @muraqib/core muraqib audit --format html -o reports/muraqib.html"} prompt />
          </>
        ),
      },
      {
        id: "text-length",
        title: "Long text reports",
        keywords: "--all --quiet --max-lines",
        body: (
          <p>
            The text report shows the worst findings first and stops at about 60 lines. It always says how much it left out.
            Use <Code>--all</Code> for every finding, or <Code>--quiet</Code> for critical and error findings only.
          </p>
        ),
      },
      {
        id: "json",
        title: "JSON",
        keywords: "--json summary exitCode",
        body: (
          <>
            <p>The JSON report has the totals, the exit code and every finding by module.</p>
            <Example id="jsonSummary" />
          </>
        ),
      },
    ],
  },
  {
    id: "resolve",
    group: "Reference",
    title: "Resolve dependencies",
    description: "Upgrade a vulnerable dependency with a plan you approve first.",
    sections: [
      {
        id: "run-resolve",
        title: "Run it",
        keywords: "muraqib resolve osv vulnerability upgrade",
        body: (
          <>
            <p>
              <Code>muraqib resolve</Code> looks up your dependencies in the OSV database and suggests an upgrade. It needs
              network access.
            </p>
            <Example id="resolvePlan" />
            <p>
              For another folder, put <Code>-p</Code> first: <Code>muraqib -p ./my-app resolve</Code>.
            </p>
          </>
        ),
      },
      {
        id: "approve",
        title: "You approve every change",
        keywords: "rollback interactive terminal lockfile",
        body: (
          <>
            <p>
              Nothing changes until you choose Yes. Muraqib then installs the upgrade and checks the result. If that fails,
              it restores <Code>package.json</Code> and the lock file. Without a terminal it only shows the plan:
            </p>
            <Example id="resolveNoTerminal" />
          </>
        ),
      },
      {
        id: "resolve-offline",
        title: "When OSV does not answer",
        keywords: "offline network timeout blocked could not be checked exit 3",
        body: (
          <>
            <p>
              Offline, after a timeout or behind a blocked host, nothing was checked. <Code>resolve</Code> says why and
              exits 3:
            </p>
            <Example id="resolveOffline" />
            <p>
              If OSV answers for only some packages, <Code>resolve</Code> names the others with the reason and still shows
              the plans it has. That alone does not change the exit code.
            </p>
          </>
        ),
      },
      {
        id: "resolve-none",
        title: "When there is nothing to upgrade",
        keywords: "no resolution available clean dependencies indirect transitive no fix exit 0 --osv",
        body: (
          <>
            <p>
              <Code>resolve</Code> can change only direct dependencies that have a fixed version. When the vulnerable
              packages are all indirect, or have no fix yet, it says how many there are:
            </p>
            <Example id="resolveNone" />
            <Callout title="Exit 0 does not always mean clean">
              This run exits 0 too. Only “Clean Dependencies” means that every lookup succeeded and no vulnerable package was
              found. To see them all, run <Code>muraqib audit --osv</Code>.
            </Callout>
          </>
        ),
      },
    ],
  },
  {
    id: "cli-options",
    group: "Reference",
    title: "CLI options",
    description: "Every command and option in muraqib --help.",
    intro: (
      <p>
        Write a value as <Code>--fail-on warning</Code> or <Code>--fail-on=warning</Code>. An unknown option exits 2 and
        nothing is checked.
      </p>
    ),
    sections: [
      {
        id: "commands",
        title: "Commands",
        keywords: "audit resolve agent context tool-schema image runtime ai doctor hook install uninstall",
        body: (
          <DataTable
            head={["Command", "What it does"]}
            rows={[
              [<Code>audit</Code>, "Run the audit. This is the default command."],
              [<Code>resolve</Code>, <><a href="#resolve">Upgrade vulnerable dependencies</a>.</>],
              [<Code>agent</Code>, "Print a JSON report for AI agents."],
              [<Code>context</Code>, "Describe Muraqib to an AI agent, as JSON."],
              [<Code>tool-schema</Code>, "Print the tool definitions for AI agents, as JSON."],
              [<Code>{"image --image <name>"}</Code>, "Scan a local Docker image. Needs Trivy."],
              [<Code>{"runtime --container <name>"}</Code>, "Inspect a running container. Read-only."],
              [<Code>ai doctor</Code>, "Check the setup of the AI features."],
              [<Code>hook install</Code>, <>Add the <a href="#ci">pre-commit hook</a>. <Code>hook uninstall</Code> removes it.</>],
            ]}
          />
        ),
      },
      ...OPTION_GROUPS.map((group) => ({
        id: group.id,
        title: group.title,
        keywords: group.options.map(([option]) => option).join(" "),
        body: <DataTable head={["Option", "What it does"]} rows={group.options.map(([option, text]) => [<Code>{option}</Code>, text])} />,
      })),
    ],
  },
];
