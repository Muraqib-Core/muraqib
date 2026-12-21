import type { ReactElement, ReactNode } from "react";
import { BookOpen, ExternalLink } from "lucide-react";
import { PACKAGE } from "../content/product";
import { TerminalPreview } from "./TerminalPreview";

function Flag({ children }: { readonly children: ReactNode }): ReactElement {
  return <span className="whitespace-nowrap font-mono text-[0.9em] text-label">{children}</span>;
}

interface Feature {
  readonly title: string;
  readonly text: ReactNode;
}

/** Sources: README.md "What it checks", "Exit codes", "Quality" (offline) and "Fits where you work". */
const FEATURES: readonly Feature[] = [
  {
    title: "One report",
    text: "Secrets, async bugs, dependencies, config, Docker and more, from twelve checks in a single run.",
  },
  {
    title: "Built for CI",
    text: (
      <>
        Critical and error findings exit 1. Warnings pass unless you add <Flag>--fail-on warning</Flag>; choose the level with <Flag>--fail-on</Flag>.
      </>
    ),
  },
  {
    title: "Offline by default",
    text: "A default audit makes no network connection. OSV, Docker and Gemini checks are opt-in flags.",
  },
  {
    title: "Ready for AI agents",
    text: (
      <>
        <Flag>muraqib agent</Flag> prints a deterministic JSON report, sorted by severity, with stable issue ids.
      </>
    ),
  },
];

const BUTTON = "inline-flex h-10 items-center rounded-md px-4 text-[15px] font-semibold transition-colors";
const LINK = "inline-flex h-10 items-center gap-2 rounded-md px-3 text-[15px] font-medium text-label transition-colors hover:bg-fill";

/** Splash home page, as Starlight's: title, tagline, actions, a card grid, then a real report. */
export function Home(): ReactElement {
  return (
    <div className="mx-auto w-full min-w-0 max-w-[1080px] px-5 pb-20 pt-14 sm:px-8 sm:pt-20">
      <section aria-labelledby="home-title" className="max-w-[720px]">
        <h1 id="home-title" className="text-[44px] font-semibold leading-[1.05] tracking-[-0.04em] text-label sm:text-[60px]">
          Muraqib{" "}
          <span lang="ar" dir="rtl" className="text-secondary">
            مراقب
          </span>
        </h1>
        <p className="mt-5 text-[19px] leading-[1.6] text-secondary sm:text-[21px]">
          A command-line audit for Node.js and TypeScript projects. Secrets, async bugs, dependencies, config and Docker
          in one report, with exit codes your CI can gate on.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-2">
          <a href="#introduction" className={`${BUTTON} bg-accent text-on-accent hover:bg-accent-hover`}>
            Get started
          </a>
          <a href="#quick-start" className={LINK}>
            Quickstart
            <BookOpen aria-hidden="true" className="size-4" strokeWidth={1.75} />
          </a>
          <a
            href={PACKAGE.repository}
            target="_blank"
            rel="noreferrer"
            className={LINK}
          >
            GitHub
            <ExternalLink aria-hidden="true" className="size-4" strokeWidth={1.75} />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </div>
      </section>

      <ul className="mt-16 grid gap-px overflow-hidden rounded-lg border border-hairline bg-hairline sm:grid-cols-2">
        {FEATURES.map(({ title, text }) => (
          <li key={title} className="bg-page p-6">
            <h2 className="text-[17px] font-semibold tracking-[-0.015em] text-label">{title}</h2>
            <p className="mt-2 text-[15.5px] leading-relaxed text-secondary">{text}</p>
          </li>
        ))}
      </ul>

      <section aria-labelledby="home-report" className="mt-20">
        <h2 id="home-report" className="text-[26px] font-semibold tracking-[-0.025em] text-label">
          A real report
        </h2>
        <p className="mt-2 max-w-[640px] text-[16px] leading-relaxed text-secondary">
          Muraqib auditing <span className="font-mono text-[14px] text-label">examples/demo-app</span>, a project seeded
          with 14 flaws, shown as the terminal report, the scorecard and the JSON for agents.
        </p>
        <div className="mt-6">
          <TerminalPreview />
        </div>
      </section>
    </div>
  );
}
