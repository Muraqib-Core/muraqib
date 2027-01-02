/**
 * Documentation pages. Each page is a list of sections; the sidebar, the "On this page" outline, search and the
 * previous/next links are all derived from this list. Facts are taken from the Muraqib repository (README.md,
 * docs/cli.md, docs/limitations.md, src/core/*) as of @muraqib/core 1.11.0.
 */
import {
  Callout,
  CiStep,
  Code,
  CodeBlock,
  ExitCodeTable,
  GradeScale,
  GuardGroup,
  InstallCard,
  OptInList,
  SeverityTable,
  WorkflowSteps,
} from "../components/blocks";
import { TerminalPreview } from "../components/TerminalPreview";
import { BOUNDARIES, DEFAULT_GUARDS, PACKAGE } from "./product";
import { FINDING_PAGES, PROJECT_PAGES } from "./guide-pages";
import { CAPTURED_VERSION } from "./real-output";
import { REFERENCE_PAGES } from "./reference-pages";
import type { DocPage } from "./types";

export const DOC_PAGES: readonly DocPage[] = [
  {
    id: "introduction",
    group: "Getting started",
    title: "Introduction",
    description: "What Muraqib is, how it works and what it needs.",
    intro: (
      <p>
        <strong>Muraqib</strong> (مراقب, “the watcher”) is a command-line audit for Node.js and TypeScript projects. It
        checks a project for hardcoded secrets, async bugs, dependency and config problems, Docker mistakes and more, and
        puts every finding in one report with an exit code that can fail a CI build.
      </p>
    ),
    sections: [
      {
        id: "how-it-works",
        title: "How it works",
        body: (
          <ol className="steps">
            <li>
              You run <Code>muraqib audit</Code>. It audits the current folder, or the one you pass with <Code>-p</Code>.
            </li>
            <li>Twelve modules check the source, the dependencies, config and env files, Docker files and images.</li>
            <li>
              Their findings go into one report. Each has a severity, a file and line where one applies, and a
              recommendation. The report is text by default; <a href="#report-formats">other formats</a> are JSON, HTML,
              SARIF, CSV and a Markdown scorecard.
            </li>
            <li>
              The exit code is <Code>1</Code> when a critical or error finding exists, and <Code>0</Code> otherwise, so
              a CI step can gate on it.
            </li>
          </ol>
        ),
      },
      {
        id: "alongside-your-tools",
        title: "Alongside your other tools",
        body: (
          <p>
            Muraqib complements ESLint, CodeQL and <Code>npm audit</Code>; it does not replace them. It adds one report
            that also covers configuration, Docker, environment variables and project health, with exit codes for CI and
            a JSON report for AI agents.
          </p>
        ),
      },
      {
        id: "what-it-does-not-do",
        title: "What it does not do",
        body: (
          <ul className="bullets">
            {BOUNDARIES.map((item) => (
              <li key={item}>{item}</li>
            ))}
            <li>
              It can report false positives, and no general rate is known. See how it was measured, on an older version, in{" "}
              <a href={`${PACKAGE.repository}/blob/main/docs/validation.md`} target="_blank" rel="noreferrer">
                real-project validation
              </a>
              .
            </li>
          </ul>
        ),
      },
      {
        id: "requirements",
        title: "Requirements",
        body: (
          <>
            <ul className="bullets">
              <li>Node.js 20.12 or later and npm 9 or later.</li>
              <li>Git, for the git hooks and for checks of git-tracked files.</li>
              <li>
                Linux, Windows and macOS run the full test suite in CI. No one has tried it on a physical Windows machine
                yet.
              </li>
            </ul>
            <Callout title="Offline by default">
              A default audit makes no network connection. <Code>--osv</Code>, <Code>--docker</Code>,{" "}
              <Code>--env</Code> and <Code>--engine</Code> turn on the scan layer, which needs network access.
            </Callout>
          </>
        ),
      },
    ],
  },
  {
    id: "quick-start",
    group: "Getting started",
    title: "Quick start",
    description: "Install Muraqib and run your first audit.",
    sections: [
      {
        id: "install",
        title: "Install",
        body: (
          <>
            <p>Add it to a project as a dev dependency, or run it once without installing.</p>
            <InstallCard />
            <p>In a pnpm project, use pnpm (add <Code>-w</Code> at a workspace root):</p>
            <CodeBlock code="pnpm add -D @muraqib/core && pnpm exec muraqib audit" prompt />
          </>
        ),
      },
      {
        id: "first-audit",
        title: "Run your first audit",
        body: (
          <>
            <p>
              From the project folder, run the audit. In a terminal it shows a spinner and a summary; in CI, or with{" "}
              <Code>--no-interactive</Code>, it prints the plain report.
            </p>
            <CodeBlock code="npx -p @muraqib/core muraqib audit --no-interactive" prompt />
          </>
        ),
      },
      {
        id: "try-the-demo",
        title: "Try it on the demo project",
        body: (
          <>
            <p>
              The repository ships <Code>examples/demo-app</Code>, a project seeded with 14 flaws. Audit it with the
              published package; no build step is needed.
            </p>
            <CodeBlock
              code={
                "git clone --depth 1 https://github.com/Muraqib-Core/muraqib.git\ncd muraqib/examples/demo-app\nnpx -p @muraqib/core muraqib audit --no-interactive"
              }
              prompt
            />
            <p>
              The run exits with code <Code>1</Code>: the demo is built to contain a critical finding and several error
              findings. Here is that run in three output formats:
            </p>
            <div className="mt-5">
              <TerminalPreview />
            </div>
            <p className="text-[13px]">
              Unedited output of <Code>@muraqib/core {CAPTURED_VERSION}</Code>. Only the absolute project path was
              shortened.
            </p>
          </>
        ),
      },
      {
        id: "next-steps",
        title: "Next steps",
        body: (
          <ul className="bullets">
            <li>
              See what each module looks for in <a href="#checks">Default checks</a>.
            </li>
            <li>
              Learn how findings fail a run and score a project in <a href="#severity">Severity and score</a>.
            </li>
            <li>
              Add the audit to your pipeline with <a href="#ci">CI/CD integration</a>.
            </li>
            <li>
              Too many findings on an existing project? Start with a <a href="#baseline">baseline</a>.
            </li>
          </ul>
        ),
      },
    ],
  },
  {
    id: "checks",
    group: "Checks",
    title: "Default checks",
    description: "The twelve modules a plain muraqib audit runs, and the ones you turn on yourself.",
    intro: (
      <p>
        A plain <Code>muraqib audit</Code> runs twelve modules. Use <Code>--modules a,b</Code> to run only some, or{" "}
        <Code>--skip-modules a,b</Code> to leave some out.
      </p>
    ),
    sections: [
      ...DEFAULT_GUARDS.map((group) => ({
        id: group.title.toLowerCase().replace(/[^a-z]+/g, "-"),
        title: group.title,
        body: <GuardGroup title={group.title} />,
      })),
      {
        id: "opt-in",
        title: "Opt-in checks",
        body: (
          <>
            <p>These need a flag, a URL or an environment variable, and do not run by default:</p>
            <OptInList />
            <p>
              OSV advisories, Docker discovery and the Gemini advisory are added with <Code>--osv</Code>,{" "}
              <Code>--docker</Code> and <Code>--ai-advisory</Code>. They need network access.
            </p>
          </>
        ),
      },
    ],
  },
  {
    id: "severity",
    group: "Checks",
    title: "Severity and score",
    description: "How a finding's severity decides the exit code, and how --report scores a project.",
    sections: [
      {
        id: "levels",
        title: "Severity levels",
        body: (
          <>
            <p>
              Every finding has one of four severities. Critical and error findings fail the run; warnings and info items
              do not, unless you pass <Code>--fail-on warning</Code> (or <Code>--fail-on-warning</Code>).
            </p>
            <SeverityTable />
          </>
        ),
      },
      {
        id: "scorecard",
        title: "The scorecard",
        body: (
          <>
            <p>
              <Code>--report</Code> (short for <Code>--format md</Code>) writes a Markdown scorecard with a README badge
              and a 0–100 score. The score is a pure function of the findings, so the same report always gives the same
              score.
            </p>
            <ul className="bullets">
              <li>Start from 100. Each finding subtracts its points; the score never goes below 0.</li>
              <li>Any critical finding in production code caps the score at 59.</li>
              <li>
                Findings in tests, <Code>e2e/</Code>, seed data, fixtures, examples and docs together can lower the score
                to 80 at most, and never trigger the 59 cap.
              </li>
              <li>The scan layer adds a low level worth −1.</li>
            </ul>
            <GradeScale />
            <Callout title="The score never changes the exit code">
              Modules that were not run do not affect the score, so run the full audit for a meaningful number.
            </Callout>
          </>
        ),
      },
    ],
  },
  ...PROJECT_PAGES,
  ...FINDING_PAGES,
  {
    id: "ci",
    group: "CI/CD",
    title: "CI/CD integration",
    description: "Run the same audit while you write, at commit time, in review and before you ship.",
    sections: [
      {
        id: "where-it-fits",
        title: "Where it fits",
        body: <WorkflowSteps />,
      },
      {
        id: "github-actions",
        title: "GitHub Actions",
        body: (
          <>
            <p>
              One step writes the scorecard to the job summary. The step fails when the audit finds a critical or error
              issue.
            </p>
            <CiStep />
            <p>
              Interactive output turns itself off in CI (<Code>CI=true</Code>), for piped output and for{" "}
              <Code>--json</Code>, so machine-readable output stays clean.
            </p>
            <p>
              On an existing project, add a <a href="#baseline">baseline</a> so that only new findings fail the step.
            </p>
          </>
        ),
      },
      {
        id: "pre-commit",
        title: "Pre-commit hook",
        body: (
          <>
            <p>
              <Code>muraqib hook install</Code> adds a pre-commit block that scans only the lines you stage. It blocks
              credentials that are almost certainly real; weaker matches are only reported. Add Muraqib to the project
              first (<Code>npm i -D @muraqib/core</Code>), or the hook has nothing to run.
            </p>
            <ul className="bullets">
              <li>
                A false positive: add <Code>muraqib-ignore-secret</Code> to the line, or bypass once with{" "}
                <Code>git commit --no-verify</Code>. In CI, a critical secret on such a line{" "}
                <a href="#hide-findings">still fails the audit</a>.
              </li>
              <li>
                The hook never traps you: when Muraqib itself cannot run, the commit goes through with a warning.
              </li>
              <li>
                Existing hooks are kept. Install adds a marked block and uninstall removes exactly that block.
              </li>
            </ul>
          </>
        ),
      },
    ],
  },
  {
    id: "exit-codes",
    group: "CI/CD",
    title: "Exit codes",
    description: "What each exit code of muraqib audit means.",
    sections: [
      {
        id: "codes",
        title: "Codes",
        body: <ExitCodeTable />,
      },
      {
        id: "notes",
        title: "Notes",
        body: (
          <ul className="bullets">
            <li>Warnings and info items never fail a run on their own.</li>
            <li>
              A module that crashes is reported as a <Code>GUARD_ERROR</Code> finding with severity error, so the run
              exits <Code>1</Code>.
            </li>
            <li>
              <Code>muraqib-agent</Code> has its own exit codes; see the{" "}
              <a href={`${PACKAGE.repository}/blob/main/docs/agent-v2.md`} target="_blank" rel="noreferrer">
                agent documentation
              </a>
              .
            </li>
          </ul>
        ),
      },
    ],
  },
  ...REFERENCE_PAGES,
];

/** Planned pages that are not written yet, shown in the sidebar as "Soon". */
export const PLANNED: readonly { readonly group: string; readonly title: string }[] = [
  { group: "Reference", title: "Git hooks" },
  { group: "Reference", title: "muraqib-agent" },
  { group: "Reference", title: "Limitations" },
];

export function findPage(id: string): DocPage | undefined {
  return DOC_PAGES.find((page) => page.id === id);
}
