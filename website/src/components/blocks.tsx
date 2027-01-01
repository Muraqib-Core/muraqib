/**
 * Reusable documentation blocks. Every value shown comes from src/content (product.ts, real-output.ts, real-examples.ts).
 */
import { useState, type ReactElement, type ReactNode } from "react";
import {
  CI_STEP,
  DEFAULT_GUARDS,
  EXIT_CODES,
  INSTALL_OPTIONS,
  OPT_IN_GUARDS,
  WORKFLOW,
  type GuardSummary,
  type Severity,
} from "../content/product";
import { EXAMPLES } from "../content/real-examples";
import { CopyButton } from "./CopyButton";
import { Segmented } from "./Segmented";

/** Inline code inside prose. */
export function Code({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <code className="whitespace-nowrap rounded-md border border-hairline bg-fill px-1.5 py-0.5 font-mono text-[0.85em] text-label">
      {children}
    </code>
  );
}

/** A dark code block with an optional file label and a copy button. */
export function CodeBlock({ code, label, prompt = false }: { readonly code: string; readonly label?: string; readonly prompt?: boolean }): ReactElement {
  return (
    <div className="mt-5 overflow-hidden rounded-lg border border-hairline bg-term">
      <div className="flex items-center justify-between border-b border-white/5 py-1 pl-4 pr-1.5">
        <span className="font-mono text-[12px] text-term-dim">{label ?? (prompt ? "Terminal" : "")}</span>
        <CopyButton text={code} label={label ?? "code"} tone="dark" />
      </div>
      <pre className="term-scroll overflow-x-auto px-4 py-3.5 font-mono text-[13px] leading-[1.7] text-term-fg">
        <code>
          {code.split("\n").map((line, index) => (
            // Static lines, never reordered.
            <div key={index} className="whitespace-pre">
              {prompt && line ? <span className="select-none text-accent-ink">$ </span> : null}
              {line}
            </div>
          ))}
        </code>
      </pre>
    </div>
  );
}

/** A command and an excerpt of what it really printed (src/content/real-examples.ts). Only the command is copied. */
export function Example({ id, label = "Terminal" }: { readonly id: keyof typeof EXAMPLES; readonly label?: string }): ReactElement {
  const { command, output, exitCode } = EXAMPLES[id];
  return (
    <div className="mt-5 overflow-hidden rounded-lg border border-hairline bg-term">
      <div className="flex items-center justify-between border-b border-white/5 py-1 pl-4 pr-1.5">
        <span className="font-mono text-[12px] text-term-dim">
          {label} · excerpt · exit code {exitCode}
        </span>
        <CopyButton text={command} label="command" tone="dark" />
      </div>
      <pre className="term-scroll overflow-x-auto px-4 py-3.5 font-mono text-[13px] leading-[1.7] text-term-fg">
        <code>
          <div className="whitespace-pre">
            <span className="select-none text-accent-ink">$ </span>
            {command}
          </div>
          <div className="whitespace-pre text-term-dim">{output}</div>
        </code>
      </pre>
    </div>
  );
}

/** A plain table in the style of the severity table. On phones each row is stacked, so nothing is cut off. */
export function DataTable({ head, rows }: { readonly head: readonly string[]; readonly rows: readonly (readonly ReactNode[])[] }): ReactElement {
  return (
    <div className="mt-5 overflow-hidden rounded-lg border border-hairline">
      <table className="w-full text-left text-[14.5px] max-sm:block">
        <thead className="bg-surface text-[13px] text-tertiary max-sm:sr-only">
          <tr>
            {head.map((title) => (
              <th key={title} scope="col" className="px-4 py-2.5 font-medium">{title}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-hairline max-sm:block">
          {rows.map((cells, row) => (
            // Static rows, never reordered.
            <tr key={row} className="max-sm:block max-sm:py-2">
              {cells.map((cell, column) => (
                <td key={column} className="px-4 py-3 align-top leading-relaxed text-secondary max-sm:block max-sm:py-1">{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A note box, as Starlight's asides. */
export function Callout({ title, children }: { readonly title: string; readonly children: ReactNode }): ReactElement {
  return (
    <aside className="mt-6 rounded-lg border-l-4 border-accent-ink bg-accent-tint px-5 py-4">
      <p className="text-[14px] font-semibold text-accent-ink">{title}</p>
      <div className="mt-1.5 text-[15px] leading-relaxed text-secondary">{children}</div>
    </aside>
  );
}

/** Install command with a choice between adding the package and running it once. */
export function InstallCard(): ReactElement {
  const [selected, setSelected] = useState(0);
  const option = INSTALL_OPTIONS[selected] ?? INSTALL_OPTIONS[0];
  if (!option) throw new Error("INSTALL_OPTIONS is empty");

  return (
    <div className="mt-5 rounded-lg border border-hairline bg-surface p-4">
      <Segmented options={INSTALL_OPTIONS} selected={selected} onSelect={setSelected} label="Install method" idBase="install" />
      <div id="install-panel" role="tabpanel" aria-labelledby={`install-tab-${option.id}`}>
        <div className="mt-3 flex items-center gap-2 rounded-lg bg-term py-1.5 pl-4 pr-1.5">
          <code className="min-w-0 flex-1 break-words font-mono text-[13.5px] leading-relaxed text-term-fg">
            <span className="select-none text-accent-ink">$ </span>
            {option.command}
          </code>
          <CopyButton text={option.command} label="install command" tone="dark" />
        </div>
        <p className="mt-2.5 text-[13.5px] leading-relaxed text-tertiary">{option.note}</p>
      </div>
    </div>
  );
}

const DOT: Readonly<Record<Severity, string>> = {
  critical: "bg-sys-red",
  error: "bg-sys-orange",
  warning: "bg-sys-yellow",
  info: "bg-sys-blue",
};

function SeverityChips({ guard }: { readonly guard: GuardSummary }): ReactElement {
  if (guard.severityNote) return <span className="text-[12px] text-tertiary">{guard.severityNote}</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {guard.severities.map((level) => (
        <span key={level} className="inline-flex items-center gap-1 rounded-full bg-fill px-2 py-0.5 text-[11.5px] text-secondary">
          <span aria-hidden="true" className={`size-1.5 rounded-full ${DOT[level]}`} />
          {level}
        </span>
      ))}
    </span>
  );
}

/** One table per guard group: guard name, what it looks for, severities. */
export function GuardGroup({ title }: { readonly title: string }): ReactElement | null {
  const group = DEFAULT_GUARDS.find((candidate) => candidate.title === title);
  if (!group) return null;
  return (
    <div className="mt-5 overflow-hidden rounded-lg border border-hairline bg-surface">
      <ul className="divide-y divide-hairline">
        {group.guards.map((guard) => (
          <li key={guard.name} className="px-5 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[13.5px] text-label">{guard.name}</span>
              <SeverityChips guard={guard} />
            </div>
            <p className="mt-1 text-[14.5px] leading-relaxed text-secondary">{guard.looksFor}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Guards that need a flag or a URL. */
export function OptInList(): ReactElement {
  return (
    <ul className="mt-4 flex flex-wrap gap-1.5">
      {OPT_IN_GUARDS.map((name) => (
        <li key={name} className="rounded-md border border-hairline bg-surface px-2 py-1 font-mono text-[12.5px] text-secondary">
          {name}
        </li>
      ))}
    </ul>
  );
}

interface SeverityRow {
  readonly level: Severity;
  readonly effect: string;
  readonly points: string;
}

/** Source: src/core/audit-exit-code.ts (what blocks) and src/core/scorecard.ts (points per severity). */
const SEVERITY_ROWS: readonly SeverityRow[] = [
  { level: "critical", effect: "Fails the run. Caps the score at 59 while one exists in production code.", points: "−25" },
  { level: "error", effect: "Fails the run. Counted as High in the scorecard.", points: "−10" },
  { level: "warning", effect: "Reported. Fails only with --fail-on warning (or --fail-on-warning). Counted as Medium.", points: "−4" },
  { level: "info", effect: "Listed, never scored.", points: "0" },
];

export function SeverityTable(): ReactElement {
  return (
    <div className="mt-5 overflow-x-auto rounded-lg border border-hairline">
      <table className="w-full min-w-[520px] text-left text-[14.5px]">
        <thead className="bg-surface text-[13px] text-tertiary">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-medium">Severity</th>
            <th scope="col" className="px-4 py-2.5 font-medium">Effect</th>
            <th scope="col" className="px-4 py-2.5 text-right font-medium">Score</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-hairline">
          {SEVERITY_ROWS.map((row) => (
            <tr key={row.level}>
              <td className="whitespace-nowrap px-4 py-3">
                <span className="inline-flex items-center gap-2 font-medium text-label">
                  <span aria-hidden="true" className={`size-2 rounded-full ${DOT[row.level]}`} />
                  {row.level}
                </span>
              </td>
              <td className="px-4 py-3 leading-relaxed text-secondary">{row.effect}</td>
              <td className="px-4 py-3 text-right font-mono tabular-nums text-label">{row.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Source: docs/cli.md "Security scorecard". */
const GRADES: readonly { readonly grade: string; readonly range: string }[] = [
  { grade: "A", range: "90–100" },
  { grade: "B", range: "80–89" },
  { grade: "C", range: "70–79" },
  { grade: "D", range: "60–69" },
  { grade: "F", range: "below 60" },
];

export function GradeScale(): ReactElement {
  return (
    <ul className="mt-5 grid grid-cols-5 overflow-hidden rounded-lg border border-hairline">
      {GRADES.map((item) => (
        <li key={item.grade} className="border-r border-hairline bg-surface px-2 py-3 text-center last:border-r-0">
          <span className="block text-[22px] font-semibold text-label">{item.grade}</span>
          <span className="block text-[12px] text-tertiary">{item.range}</span>
        </li>
      ))}
    </ul>
  );
}

export function WorkflowSteps(): ReactElement {
  return (
    <ol className="mt-5 space-y-3">
      {WORKFLOW.map((step) => {
        return (
          <li key={step.stage} className="rounded-lg border border-hairline bg-surface p-4 sm:p-5">
            <h3 className="text-[16px] font-semibold text-label">{step.stage}</h3>
            <p className="mt-1.5 text-[14.5px] leading-relaxed text-secondary">{step.result}</p>
            <div className="mt-3 flex items-center gap-1 rounded-lg bg-term py-1 pl-3 pr-1">
              <code className="min-w-0 flex-1 break-words font-mono text-[12.5px] leading-relaxed text-term-fg">{step.command}</code>
              <CopyButton text={step.command} label={`${step.stage} command`} tone="dark" />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function CiStep(): ReactElement {
  return <CodeBlock code={CI_STEP} label=".github/workflows/audit.yml" />;
}

const CODE_STYLE: Readonly<Record<string, string>> = {
  "0": "bg-sys-green/15 text-sys-green",
  "1": "bg-sys-red/15 text-[#ff6961]",
  "3": "bg-sys-orange/15 text-sys-orange",
  "130": "bg-fill text-secondary",
};

export function ExitCodeTable(): ReactElement {
  return (
    <div className="mt-5 overflow-hidden rounded-lg border border-hairline">
      <table className="w-full text-left text-[14.5px]">
        <thead className="bg-surface text-[13px] text-tertiary">
          <tr>
            <th scope="col" className="w-20 px-4 py-2.5 font-medium">Code</th>
            <th scope="col" className="px-4 py-2.5 font-medium">Meaning</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-hairline">
          {EXIT_CODES.map((exit) => (
            <tr key={exit.code}>
              <td className="px-4 py-3 align-top">
                <span className={`inline-flex min-w-10 justify-center rounded-md px-2 py-0.5 font-mono text-[13.5px] font-semibold ${CODE_STYLE[exit.code] ?? "bg-fill text-label"}`}>
                  {exit.code}
                </span>
              </td>
              <td className="px-4 py-3 leading-relaxed text-secondary">{exit.meaning}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
