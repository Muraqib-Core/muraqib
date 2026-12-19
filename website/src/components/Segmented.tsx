import { useRef, type KeyboardEvent, type ReactElement } from "react";

export interface SegmentOption {
  readonly id: string;
  readonly label: string;
}

interface SegmentedProps {
  readonly options: readonly SegmentOption[];
  readonly selected: number;
  readonly onSelect: (index: number) => void;
  /** Accessible name of the control. */
  readonly label: string;
  /** id prefix: tab `i` gets `${idBase}-tab-${id}` and controls `${idBase}-panel`. */
  readonly idBase: string;
  readonly tone?: "light" | "dark";
}

/** iOS-style segmented control with tab semantics and arrow-key navigation. */
export function Segmented({ options, selected, onSelect, label, idBase, tone = "light" }: SegmentedProps): ReactElement {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKey = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const count = options.length;
    let next: number | undefined;
    if (event.key === "ArrowRight") next = (selected + 1) % count;
    else if (event.key === "ArrowLeft") next = (selected - 1 + count) % count;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = count - 1;
    if (next === undefined) return;
    event.preventDefault();
    onSelect(next);
    refs.current[next]?.focus();
  };

  const track = tone === "dark" ? "bg-white/10" : "bg-fill";
  const on = tone === "dark" ? "bg-white/20 text-term-fg shadow-sm" : "bg-raised text-label shadow-[0_1px_3px_rgb(0_0_0/0.35)]";
  const off = tone === "dark" ? "text-term-dim hover:text-term-fg" : "text-secondary hover:text-label";

  return (
    <div role="tablist" aria-label={label} className={`inline-flex rounded-[10px] p-[3px] ${track}`}>
      {options.map((option, index) => {
        const isOn = index === selected;
        return (
          <button
            key={option.id}
            ref={(node) => {
              refs.current[index] = node;
            }}
            id={`${idBase}-tab-${option.id}`}
            role="tab"
            type="button"
            aria-selected={isOn}
            aria-controls={`${idBase}-panel`}
            tabIndex={isOn ? 0 : -1}
            onClick={() => onSelect(index)}
            onKeyDown={onKey}
            className={`rounded-[8px] px-3.5 py-1.5 text-[13px] font-medium transition-all duration-200 ${isOn ? on : off}`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
