import { useEffect, useRef, useState, type ReactElement } from "react";
import { Check, Copy } from "lucide-react";

interface CopyButtonProps {
  readonly text: string;
  /** What is being copied, for screen readers ("install command"). */
  readonly label: string;
  readonly tone?: "light" | "dark";
}

type CopyState = "idle" | "copied" | "failed";

/** Icon button that copies `text` and announces the result politely. */
export function CopyButton({ text, label, tone = "light" }: CopyButtonProps): ReactElement {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), 1800);
  };

  const colors =
    tone === "dark"
      ? "text-term-dim hover:bg-white/10 hover:text-term-fg"
      : "text-tertiary hover:bg-fill hover:text-label";
  const status = state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "";

  return (
    <button
      type="button"
      onClick={() => void copy()}
      className={`relative inline-flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors ${colors}`}
      aria-label={`Copy ${label}`}
    >
      {state === "copied" ? (
        <Check aria-hidden="true" className="size-4 text-sys-green" strokeWidth={2.25} />
      ) : (
        <Copy aria-hidden="true" className="size-4" strokeWidth={1.75} />
      )}
      <span className="sr-only" aria-live="polite">
        {status}
      </span>
    </button>
  );
}
