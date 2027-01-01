import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { Search } from "lucide-react";
import { DOC_PAGES } from "../content/pages";

interface Entry {
  readonly pageId: string;
  readonly sectionId?: string;
  readonly title: string;
  readonly context: string;
  /** Extra words to find the entry by (option names, file names); not shown. */
  readonly keywords?: string | undefined;
}

/** Every page and section heading, searchable by title and keywords. */
const ENTRIES: readonly Entry[] = DOC_PAGES.flatMap((page) => [
  { pageId: page.id, title: page.title, context: page.group },
  ...page.sections.map((section) => ({ pageId: page.id, sectionId: section.id, title: section.title, context: page.title, keywords: section.keywords })),
]);

function go(entry: Entry): void {
  window.location.hash = entry.pageId;
  if (entry.sectionId) {
    const sectionId = entry.sectionId;
    // Wait for the page to render before scrolling to the heading.
    window.setTimeout(() => document.getElementById(sectionId)?.scrollIntoView({ block: "start" }), 60);
  }
}

interface SearchDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

/** Search over page titles, section headings and section keywords (Ctrl/⌘ K). */
export function SearchDialog({ open, onClose }: SearchDialogProps): ReactElement | null {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ENTRIES.filter((entry) => !entry.sectionId);
    const inTitle = (entry: Entry): boolean => `${entry.title} ${entry.context}`.toLowerCase().includes(q);
    const byKeyword = ENTRIES.filter((entry) => !inTitle(entry) && entry.keywords?.toLowerCase().includes(q));
    return [...ENTRIES.filter(inTitle), ...byKeyword];
  }, [query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setCursor(0);
    input.current?.focus();
  }, [open]);

  if (!open) return null;

  const choose = (entry: Entry | undefined): void => {
    if (!entry) return;
    onClose();
    go(entry);
  };

  const onKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setCursor((value) => Math.min(value + 1, results.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setCursor((value) => Math.max(value - 1, 0));
    } else if (event.key === "Enter") {
      choose(results[cursor]);
    } else if (event.key === "Escape") {
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-[12vh] backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search the documentation"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-[600px] overflow-hidden rounded-2xl border border-hairline bg-surface shadow-lift"
      >
        <div className="flex items-center gap-3 border-b border-hairline px-4">
          <Search aria-hidden="true" className="size-5 text-tertiary" />
          <input
            ref={input}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setCursor(0);
            }}
            onKeyDown={onKey}
            placeholder="Search pages and sections"
            aria-label="Search"
            aria-controls="search-results"
            aria-activedescendant={results[cursor] ? `search-${cursor}` : undefined}
            className="h-14 flex-1 bg-transparent text-[16px] text-label outline-none placeholder:text-tertiary"
          />
          <kbd className="rounded border border-hairline px-1.5 py-0.5 font-mono text-[11px] text-tertiary">Esc</kbd>
        </div>
        <ul id="search-results" role="listbox" className="thin-scroll max-h-[50vh] overflow-y-auto p-2">
          {results.length === 0 ? (
            <li className="px-3 py-6 text-center text-[14px] text-tertiary">No results for “{query}”.</li>
          ) : (
            results.map((entry, index) => {
              const on = index === cursor;
              return (
                <li
                  key={`${entry.pageId}-${entry.sectionId ?? ""}`}
                  id={`search-${index}`}
                  role="option"
                  aria-selected={on}
                  onMouseEnter={() => setCursor(index)}
                  onClick={() => choose(entry)}
                  className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 ${on ? "bg-accent-tint" : ""}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-[15px] ${on ? "text-accent-ink" : "text-label"}`}>{entry.title}</span>
                    <span className="block truncate text-[12.5px] text-tertiary">{entry.context}</span>
                  </span>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}
