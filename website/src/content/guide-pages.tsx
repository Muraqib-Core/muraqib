/**
 * Pages about project shapes and about managing findings. Sources: docs/cli.md (baseline), docs/guards.md
 * (suppression), docs/subsystems/config-audit.md (tsconfig, split projects) and docs/limitations.md. Every behaviour
 * was run on @muraqib/core 1.12.0; the output comes from real-examples.ts.
 */
import { Code, CodeBlock, DataTable, Example } from "../components/blocks";
import type { DocPage } from "./types";

export const PROJECT_PAGES: readonly DocPage[] = [
  {
    id: "project-layouts",
    group: "Projects",
    title: "Split projects and monorepos",
    description: "How Muraqib audits a project that holds more than one package.json.",
    sections: [
      {
        id: "split-projects",
        title: "Split projects",
        keywords: "backend frontend apps found nested no root package.json",
        body: (
          <>
            <p>
              A split project has apps such as <Code>backend/</Code> and <Code>frontend/</Code>, and no{" "}
              <Code>package.json</Code> at the root. Run Muraqib from the root. It finds every app up to two folders deep
              and names them in the report:
            </p>
            <Example id="splitApps" />
          </>
        ),
      },
      {
        id: "split-findings",
        title: "Findings in each app",
        keywords: "backend frontend path .gitignore inherit",
        body: (
          <>
            <p>
              The settings, dependencies and Node version of each app are checked on their own, and each finding shows its
              path from the root. A <Code>.gitignore</Code> or <Code>tsconfig.json</Code> at the root covers the apps that
              have none.
            </p>
            <Example id="splitFindings" />
          </>
        ),
      },
      {
        id: "monorepos",
        title: "Monorepos",
        keywords: "packages not checked --workspaces pnpm uncheckedPackages",
        body: (
          <>
            <p>
              A monorepo has a <Code>package.json</Code> at the root and more in its packages. Source checks read every
              folder, but <Code>compatibility-guard</Code> and <Code>config-guard</Code> read only the root settings. The
              text and JSON reports name the packages they skipped. Here <Code>packages/a</Code> allows Node.js 14, and the
              run still passes:
            </p>
            <Example id="monorepoNotice" />
            <p>
              This line is information: it says to use <Code>--workspaces</Code>, and does not change the exit code.
            </p>
          </>
        ),
      },
      {
        id: "workspaces",
        title: "Check every package",
        keywords: "--workspaces monorepo nested packages pnpm yarn npm workspaces lock file baseline",
        body: (
          <>
            <p>
              Add <Code>--workspaces</Code> to check the settings, lock file and Node version of each package too. Use it
              when your packages have their own <Code>package.json</Code> settings, <Code>tsconfig.json</Code> or lock file.
              The same project now fails, and the finding names the package:
            </p>
            <Example id="workspacesRun" />
            <ul className="bullets">
              <li>It checks the packages named in the “not checked” line, declared as workspaces or not.</li>
              <li>
                A cause that packages share is reported once. For example, a loose setting in a shared{" "}
                <Code>tsconfig</Code> is one finding, at that file.
              </li>
              <li>
                It changes nothing for a single app, or for a split project without a root <Code>package.json</Code>: its
                apps are always checked.
              </li>
              <li>
                A package that links outside the project is never read. It stays in the “not checked” line, with the reason.
              </li>
            </ul>
            <p>
              The first run can find new problems and fail. If you use a <a href="#baseline">baseline</a>, use the same
              setting in every run that shares it.
            </p>
          </>
        ),
      },
      {
        id: "one-package",
        title: "Check one package",
        keywords: "-p --project --modules compatibility monorepo",
        body: (
          <>
            <p>
              <Code>--workspaces</Code> checks them all. To check the Node version and dependencies of only one, run the
              compatibility module on it:
            </p>
            <Example id="monorepoPackage" />
            <p>
              Keep the <Code>--modules</Code> filter: a full audit treats the package folder as the whole project, so it can
              report a <Code>tsconfig.json</Code> or <Code>.gitignore</Code> as missing when it is at the monorepo root.
            </p>
          </>
        ),
      },
    ],
  },
  {
    id: "typescript-settings",
    group: "Projects",
    title: "TypeScript settings",
    description: "What config-guard checks in tsconfig.json.",
    sections: [
      {
        id: "strict",
        title: "strict",
        keywords: "tsconfig.json strict mode config-guard",
        body: (
          <>
            <p>
              <Code>strict</Code> should be on. <Code>"strict": false</Code> is always a warning. With TypeScript 5 or
              older, leaving it out is a warning too, because it is off by default there.
            </p>
            <Example id="strictMissing" label="TypeScript 5, no strict" />
          </>
        ),
      },
      {
        id: "typescript-6",
        title: "TypeScript 6",
        keywords: "strict default version tsconfig",
        body: (
          <>
            <p>
              TypeScript 6 turns <Code>strict</Code> on by default, so leaving it out is fine. Muraqib reads the version
              from <Code>node_modules</Code>, the lock file or <Code>package.json</Code>. If it finds none, the warning stays.
            </p>
            <Example id="strictTs6" label="TypeScript 6, no strict" />
          </>
        ),
      },
      {
        id: "no-implicit-any",
        title: "noImplicitAny",
        keywords: "any tsconfig error",
        body: (
          <>
            <p>
              <Code>"noImplicitAny": false</Code> in <Code>tsconfig.json</Code> is an error and fails the run.
            </p>
            <Example id="noImplicitAny" />
          </>
        ),
      },
      {
        id: "referenced-files",
        title: "Referenced files",
        keywords: "references vite tsconfig.app.json noImplicitAny solution",
        body: (
          <>
            <p>
              Vite creates a <Code>tsconfig.json</Code> with only <Code>files: []</Code> and <Code>references</Code>.
              Muraqib then reads the files it points to. There, <Code>"noImplicitAny": false</Code> is a warning.
            </p>
            <Example id="noImplicitAnyReferenced" />
          </>
        ),
      },
      {
        id: "extends-packages",
        title: "What is not read",
        keywords: "extends @tsconfig base config",
        body: (
          <p>
            Settings that come from an installed package, such as <Code>"extends": "@tsconfig/node20"</Code>, are not read.
            Muraqib sees only what your project writes itself.
          </p>
        ),
      },
    ],
  },
];

export const FINDING_PAGES: readonly DocPage[] = [
  {
    id: "baseline",
    group: "Managing findings",
    title: "Baseline",
    description: "Start using Muraqib on an existing project: accept today's findings and fail only on new ones.",
    sections: [
      {
        id: "record",
        title: "1. Record today's findings",
        keywords: "--update-baseline .muraqib-baseline.json adopt existing project",
        body: (
          <>
            <p>Run this once. It writes the current findings to a file and exits 0.</p>
            <Example id="baselineWrite" />
            <p>
              Commit <Code>.muraqib-baseline.json</Code>, so your team and CI use the same list.
            </p>
          </>
        ),
      },
      {
        id: "use-in-ci",
        title: "2. Use it in CI",
        keywords: "--baseline new findings gate",
        body: (
          <>
            <p>The accepted findings are hidden. Only a new one can fail the run.</p>
            <Example id="baselineRun" />
          </>
        ),
      },
      {
        id: "prune",
        title: "3. Remove what you fixed",
        keywords: "--prune shrink baseline",
        body: (
          <>
            <p>
              After a fix, <Code>--prune</Code> removes from the file every finding that no longer occurs. It never adds one.
            </p>
            <Example id="baselinePrune" />
            <p>
              <Code>--update-baseline</Code> is different: it accepts every current finding, new ones too. Review its diff
              before you commit it.
            </p>
          </>
        ),
      },
      {
        id: "what-is-new",
        title: "What counts as new",
        keywords: "fingerprint line number count secret",
        body: (
          <ul className="bullets">
            <li>A finding is known by its module, rule, file and message. Moving it to another line does not make it new.</li>
            <li>A second identical finding in the same file is new.</li>
            <li>For a secret, changing its line makes it new.</li>
          </ul>
        ),
      },
      {
        id: "same-options",
        title: "Use the same options every time",
        keywords: "--osv --modules --workspaces monorepo recover baseline",
        body: (
          <>
            <p>
              A run with fewer checks does not see every accepted finding, and <Code>--prune</Code> would then delete them.
              Record, check and prune with the same options, for example always with <Code>--osv</Code> or always without it.
            </p>
            <p>
              In a monorepo, use <a href="#project-layouts"><Code>--workspaces</Code></a> in every run that shares the
              baseline, or in none. Without it, <Code>--prune</Code> removes the accepted findings of the nested packages
              from the file, and so does <Code>--update-baseline</Code>. To get them back, record them again:
            </p>
            <CodeBlock code={"npx -p @muraqib/core muraqib audit --workspaces --update-baseline"} prompt />
          </>
        ),
      },
    ],
  },
  {
    id: "hide-findings",
    group: "Managing findings",
    title: "Hide findings",
    description: "Leave out files or single lines you have reviewed.",
    sections: [
      {
        id: "ignore-file",
        title: "Files and folders",
        keywords: ".muraqibignore gitignore exclude",
        body: (
          <>
            <p>
              List them in <Code>.muraqibignore</Code> at the project root. It uses the same syntax as{" "}
              <Code>.gitignore</Code>.
            </p>
            <CodeBlock code="legacy/" label=".muraqibignore" />
            <p>The report then has a line like this:</p>
            <Example id="ignoreFile" />
          </>
        ),
      },
      {
        id: "ignore-comments",
        title: "One line",
        keywords: "muraqib-ignore-secret muraqib-ignore-env muraqib-ignore-security muraqib-ignore-react muraqib-ignore-dead comment suppress false positive",
        body: (
          <>
            <p>Add a comment to the line:</p>
            <CodeBlock code={"const url = process.env.BASE_URL; // muraqib-ignore-env"} label="src/env.js" />
            <DataTable
              head={["Comment", "Hides", "Where"]}
              rows={[
                [<Code>muraqib-ignore-secret</Code>, "A secret (see below)", "Same line"],
                [<Code>muraqib-ignore-env</Code>, "An undocumented variable", "Same line"],
                [<Code>muraqib-ignore-security</Code>, "An insecure code pattern", "Same line or the line above"],
                [<Code>muraqib-ignore-react</Code>, "A React finding", "Same line or the line above"],
                [<Code>muraqib-ignore-dead</Code>, "Dead code", "Same line or the line above"],
              ]}
            />
          </>
        ),
      },
      {
        id: "secrets",
        title: "Secrets stay visible",
        keywords: "SECRET_SUPPRESSED muraqib-ignore-secret CI critical",
        body: (
          <>
            <p>A hidden secret is still listed, without its value:</p>
            <Example id="suppressedSecret" />
            <p>
              In CI, a hidden <strong>critical</strong> secret still fails the run. To accept a false positive there, remove
              the comment and record the finding in a <a href="#baseline">baseline</a>.
            </p>
            <Example id="suppressedSecretCi" label="CI=true" />
          </>
        ),
      },
      {
        id: "no-ignore",
        title: "See everything again",
        keywords: "--no-ignore",
        body: (
          <>
            <p>
              <Code>--no-ignore</Code> turns off <Code>.muraqibignore</Code> and <Code>muraqib-ignore-secret</Code>. The other
              comments still apply.
            </p>
            <CodeBlock code="npx -p @muraqib/core muraqib audit --no-ignore" prompt />
          </>
        ),
      },
    ],
  },
];
