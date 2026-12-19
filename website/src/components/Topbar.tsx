import type { ReactElement } from "react";
import { ExternalLink, Menu, Search, X } from "lucide-react";
import { PACKAGE } from "../content/product";

interface TopbarProps {
  readonly menuOpen: boolean;
  readonly onToggleMenu: () => void;
  readonly onOpenSearch: () => void;
}

/** Sticky top bar: site title with version, search, GitHub link, and the menu button below lg. */
export function Topbar({ menuOpen, onToggleMenu, onOpenSearch }: TopbarProps): ReactElement {
  return (
    <header className="sticky top-0 z-40 h-16 border-b border-hairline bg-page/90 backdrop-blur-md">
      <div className="flex h-full items-center gap-4 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5 lg:w-[248px]">
          <a href="#" className="truncate rounded-md text-[18px] font-semibold tracking-[-0.02em] text-label">
            Muraqib
          </a>
          <a
            href={`${PACKAGE.repository}/releases`}
            target="_blank"
            rel="noreferrer"
            className="shrink-0 rounded-full border border-hairline px-2 py-0.5 font-mono text-[11.5px] tabular-nums text-secondary transition-colors hover:border-tertiary hover:text-label"
          >
            v{PACKAGE.version}
            <span className="sr-only"> release notes (opens in a new tab)</span>
          </a>
        </div>

        <button
          type="button"
          onClick={onOpenSearch}
          className="ml-auto flex h-10 items-center gap-2.5 rounded-lg border border-hairline bg-surface px-3 text-[14px] text-tertiary transition-colors hover:border-tertiary hover:text-secondary sm:w-72 md:ml-0 md:mr-auto"
          aria-label="Search the documentation"
          aria-keyshortcuts="Control+K Meta+K"
        >
          <Search aria-hidden="true" className="size-4" />
          <span className="hidden sm:inline">Search</span>
          <kbd className="ml-auto hidden rounded border border-hairline px-1.5 py-0.5 font-mono text-[11px] text-tertiary sm:inline">
            Ctrl K
          </kbd>
        </button>

        <a
          href={PACKAGE.repository}
          target="_blank"
          rel="noreferrer"
          className="hidden items-center gap-2 rounded-md px-2.5 py-2 text-[14px] text-secondary transition-colors hover:bg-fill hover:text-label sm:inline-flex"
        >
          GitHub
          <ExternalLink aria-hidden="true" className="size-4" strokeWidth={1.75} />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>

        <button
          type="button"
          onClick={onToggleMenu}
          aria-expanded={menuOpen}
          aria-controls="docs-drawer"
          className="-mr-1.5 inline-flex size-10 items-center justify-center rounded-lg text-secondary hover:bg-fill hover:text-label lg:hidden"
        >
          <span className="sr-only">{menuOpen ? "Close navigation" : "Open navigation"}</span>
          {menuOpen ? <X aria-hidden="true" className="size-5" /> : <Menu aria-hidden="true" className="size-5" />}
        </button>
      </div>
    </header>
  );
}
