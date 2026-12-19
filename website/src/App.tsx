import { useEffect, useState, type ReactElement } from "react";
import { findPage } from "./content/pages";
import { useHashRoute } from "./hooks/useHashRoute";
import { DocView } from "./components/DocView";
import { Home } from "./components/Home";
import { SearchDialog } from "./components/SearchDialog";
import { Sidebar } from "./components/Sidebar";
import { Topbar } from "./components/Topbar";

/** Site shell: top bar, sidebar (a drawer below lg) and either the home page or a documentation page. */
export function App(): ReactElement {
  const route = useHashRoute();
  const page = findPage(route);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    document.title = page ? `${page.title} · Muraqib` : "Muraqib: audit for Node.js and TypeScript projects";
  }, [page]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      } else if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    document.body.style.overflow = menuOpen || searchOpen ? "hidden" : "";
  }, [menuOpen, searchOpen]);

  useEffect(() => {
    const wide = window.matchMedia("(min-width: 1024px)");
    const onWide = (): void => {
      if (wide.matches) setMenuOpen(false);
    };
    wide.addEventListener("change", onWide);
    return () => wide.removeEventListener("change", onWide);
  }, []);

  return (
    <>
      <a
        href="#main"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("main")?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-[60] focus:rounded-full focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:text-on-accent"
      >
        Skip to content
      </a>

      <Topbar menuOpen={menuOpen} onToggleMenu={() => setMenuOpen((open) => !open)} onOpenSearch={() => setSearchOpen(true)} />

      <div className="flex">
        {page ? (
          <aside className="sticky top-16 hidden h-[calc(100dvh-4rem)] w-[280px] shrink-0 border-r border-hairline bg-sidebar lg:block">
            <Sidebar current={page.id} />
          </aside>
        ) : null}

        <div
          id="docs-drawer"
          className={`fixed inset-0 top-16 z-30 lg:hidden ${menuOpen ? "" : "pointer-events-none"}`}
          aria-hidden={!menuOpen}
          inert={!menuOpen}
        >
          <div
            onClick={() => setMenuOpen(false)}
            className={`absolute inset-0 bg-black/50 transition-opacity duration-300 ${menuOpen ? "opacity-100" : "opacity-0"}`}
          />
          <div
            className={`absolute inset-y-0 left-0 w-[min(300px,85vw)] border-r border-hairline bg-sidebar transition-transform duration-300 ease-out ${
              menuOpen ? "translate-x-0" : "-translate-x-full"
            }`}
          >
            <Sidebar current={page?.id ?? ""} onNavigate={() => setMenuOpen(false)} />
          </div>
        </div>

        <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 outline-none">
          {page ? <DocView key={page.id} page={page} /> : <Home />}
        </main>
      </div>

      <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} />
    </>
  );
}
