import { useState, type ReactElement, type ReactNode } from "react";
import { AGENT_JSON, AUDIT_EXIT_CODE, AUDIT_REPORT_MD, AUDIT_TEXT } from "../content/real-output";
import { CopyButton } from "./CopyButton";
import { Segmented } from "./Segmented";

type Highlighter = (line: string) => ReactNode;

interface OutputTab {
  readonly id: string;
  readonly label: string;
  readonly command: string;
  readonly body: string;
  readonly highlight: Highlighter;
}

const SEVERITY_CLASS: Readonly<Record<string, string>> = {
  critical: "text-[#ff6961]",
  error: "text-[#ffa94d]",
  warning: "text-[#ffd60a]",
  info: "text-[#64d2ff]",
};

/** Colours a line of the text report by what it is. The text itself is never changed. */
function highlightText(line: string): ReactNode {
  const severity = /\[(critical|error|warning|info)\]/.exec(line)?.[1];
  if (severity) return <span className={SEVERITY_CLASS[severity]}>{line}</span>;

  const moduleLine = /^(\s+)(ran|skipped|failed)(\s+)(\S+)(.*)$/.exec(line);
  if (moduleLine) {
    const [, indent, status, gap, name, rest] = moduleLine;
    const statusClass = status === "ran" ? "text-[#30d158]" : status === "failed" ? "text-[#ff6961]" : "text-term-dim";
    return (
      <>
        {indent}
        <span className={statusClass}>{status}</span>
        {gap}
        <span className="text-term-fg">{name}</span>
        <span className="text-term-dim">{rest}</span>
      </>
    );
  }

  if (/^[╔║╚]/.test(line)) return <span className="text-accent-ink">{line}</span>;
  if (/^[─═]+$/.test(line.trim())) return <span className="text-term-line">{line}</span>;
  if (/^(📊|🔍|Severity key)/u.test(line)) return <span className="font-semibold text-term-fg">{line}</span>;
  if (/^\s+→/.test(line)) return <span className="text-term-dim">{line}</span>;
  return <span className="text-[#d1d1d6]">{line}</span>;
}

/** Colours the Markdown scorecard: headings, the score line and table rows. */
function highlightMarkdown(line: string): ReactNode {
  if (line.startsWith("#")) return <span className="font-semibold text-accent-ink">{line}</span>;
  if (line.startsWith("**Overall score")) return <span className="font-semibold text-term-fg">{line}</span>;
  if (line.startsWith("|")) return <span className="text-[#d1d1d6]">{line}</span>;
  if (line.startsWith("- **Critical**")) return <span className={SEVERITY_CLASS.critical}>{line}</span>;
  if (line.startsWith("- **High**")) return <span className={SEVERITY_CLASS.error}>{line}</span>;
  return <span className="text-term-dim">{line}</span>;
}

const JSON_TOKEN = /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?)|(true|false|null)/g;

/** Colours JSON keys, strings, numbers and literals. */
function highlightJson(line: string): ReactNode {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of line.matchAll(JSON_TOKEN)) {
    const index = match.index;
    if (index > last) parts.push(line.slice(last, index));
    const [token, str, colon, num, literal] = match;
    let className = "text-[#d1d1d6]";
    if (str && colon) className = "text-[#ffd18a]";
    else if (num) className = "text-[#64d2ff]";
    else if (literal) className = "text-[#30d158]";
    parts.push(
      <span key={index} className={className}>
        {token}
      </span>,
    );
    last = index + token.length;
  }
  if (last < line.length) parts.push(line.slice(last));
  return <span className="text-term-dim">{parts}</span>;
}

const TABS: readonly OutputTab[] = [
  { id: "text", label: "Text", command: "muraqib audit --no-interactive", body: AUDIT_TEXT, highlight: highlightText },
  { id: "report", label: "Scorecard", command: "muraqib audit --report", body: AUDIT_REPORT_MD, highlight: highlightMarkdown },
  { id: "agent", label: "Agent JSON", command: "muraqib agent", body: AGENT_JSON, highlight: highlightJson },
];

/** A dark terminal window showing real Muraqib output in three formats. */
export function TerminalPreview(): ReactElement {
  const [active, setActive] = useState(0);
  const current = TABS[active] ?? TABS[0];
  if (!current) throw new Error("TerminalPreview needs at least one tab");
  const lines = current.body.split("\n");

  return (
    <div className="overflow-hidden rounded-2xl bg-term shadow-term ring-1 ring-black/10">
      <div className="flex flex-wrap items-center gap-3 border-b border-white/5 bg-term-bar px-4 py-2.5">
        <span aria-hidden="true" className="flex gap-2">
          <span className="size-3 rounded-full bg-[#ff5f57]" />
          <span className="size-3 rounded-full bg-[#febc2e]" />
          <span className="size-3 rounded-full bg-[#28c840]" />
        </span>
        <div className="mx-auto sm:mx-0 sm:ml-auto">
          <Segmented
            options={TABS}
            selected={active}
            onSelect={setActive}
            label="Output format"
            idBase="output"
            tone="dark"
          />
        </div>
      </div>

      <div className="flex items-center gap-2 border-b border-white/5 py-1.5 pl-4 pr-2 font-mono text-[12.5px]">
        <span className="min-w-0 flex-1 truncate">
          <span className="text-term-dim">~/demo-app</span> <span className="text-accent-ink">$</span>{" "}
          <span className="text-term-fg">{current.command}</span>
        </span>
        <span className="shrink-0 rounded-md bg-[#ff453a]/15 px-2 py-0.5 text-[11.5px] text-[#ff6961]">
          exit {AUDIT_EXIT_CODE}
        </span>
        <CopyButton text={current.command} label="command" tone="dark" />
      </div>

      <div
        id="output-panel"
        role="tabpanel"
        aria-labelledby={`output-tab-${current.id}`}
        tabIndex={0}
        className="term-scroll h-[28rem] overflow-auto px-4 py-3 sm:h-[34rem]"
      >
        <pre className="font-mono text-[12px] leading-[1.65] sm:text-[12.5px]">
          <code>
            {lines.map((line, index) => (
              // Lines are static and never reordered, so the index is a stable key.
              <div key={index} className="min-h-[1.65em] whitespace-pre">
                {current.highlight(line)}
              </div>
            ))}
          </code>
        </pre>
      </div>
    </div>
  );
}
