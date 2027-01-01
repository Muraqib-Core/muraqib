import { useMemo, type ReactElement } from "react";
import { ArrowLeft, ArrowRight, ChevronDown } from "lucide-react";
import { DOC_PAGES } from "../content/pages";
import type { DocPage } from "../content/types";
import { useScrollSpy } from "../hooks/useScrollSpy";

const TOP = "_top";

function scrollToSection(id: string): void {
  if (id === TOP) {
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

interface OutlineProps {
  readonly page: DocPage;
  readonly active: string | undefined;
}

/** The "On this page" list. Uses buttons, not hash links, because the hash names the page. */
function Outline({ page, active }: OutlineProps): ReactElement {
  const items = [{ id: TOP, title: "Overview" }, ...page.sections];
  return (
    <ul className="space-y-px text-[14px]">
      {items.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            onClick={() => scrollToSection(item.id)}
            aria-current={item.id === active ? "location" : undefined}
            className={`block w-full border-l-2 py-1 pl-3 text-left transition-colors ${
              item.id === active ? "border-accent-ink text-accent-ink" : "border-transparent text-tertiary hover:text-label"
            }`}
          >
            {item.title}
          </button>
        </li>
      ))}
    </ul>
  );
}

function Pager({ page }: { readonly page: DocPage }): ReactElement {
  const index = DOC_PAGES.findIndex((candidate) => candidate.id === page.id);
  const prev = DOC_PAGES[index - 1];
  const next = DOC_PAGES[index + 1];
  const card =
    "no-prose group flex flex-1 flex-col rounded-lg border border-hairline p-4 transition-colors hover:border-accent-ink/60";
  return (
    <nav aria-label="Pagination" className="mt-16 flex flex-col gap-3 sm:flex-row">
      {prev ? (
        <a href={`#${prev.id}`} rel="prev" className={card}>
          <span className="flex items-center gap-1.5 text-[13px] text-tertiary">
            <ArrowLeft aria-hidden="true" className="size-3.5" />
            Previous
          </span>
          <span className="mt-1 text-[17px] font-medium text-label group-hover:text-accent-ink">{prev.title}</span>
        </a>
      ) : null}
      {next ? (
        <a href={`#${next.id}`} rel="next" className={`${card} items-end text-right`}>
          <span className="flex items-center gap-1.5 text-[13px] text-tertiary">
            Next
            <ArrowRight aria-hidden="true" className="size-3.5" />
          </span>
          <span className="mt-1 text-[17px] font-medium text-label group-hover:text-accent-ink">{next.title}</span>
        </a>
      ) : null}
    </nav>
  );
}

/** A documentation page: title, description, sections, an outline on the right (in a disclosure on small screens) and previous/next links. */
export function DocView({ page }: { readonly page: DocPage }): ReactElement {
  const ids = useMemo(() => [TOP, ...page.sections.map((section) => section.id)], [page]);
  const active = useScrollSpy(ids);

  return (
    <div className="flex min-w-0 flex-1 justify-center gap-12 px-5 sm:px-8 xl:px-12">
      <article className="min-w-0 max-w-[740px] flex-1 pb-16 pt-10">
        <details className="group mb-8 rounded-lg border border-hairline bg-surface xl:hidden">
          <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-[14px] font-medium text-label [&::-webkit-details-marker]:hidden">
            On this page
            <ChevronDown aria-hidden="true" className="size-4 text-tertiary transition-transform group-open:rotate-180" />
          </summary>
          <div className="border-t border-hairline px-4 py-3">
            <Outline page={page} active={active} />
          </div>
        </details>

        <h1 className="text-[34px] font-semibold leading-tight tracking-[-0.03em] text-label sm:text-[40px]">{page.title}</h1>
        <p className="mt-3 text-[18px] leading-relaxed text-secondary">{page.description}</p>

        <div className="prose-doc mt-6 text-[16px]">
          {page.intro}
          {page.sections.map((section) => (
            <section key={section.id} id={section.id} aria-labelledby={`${section.id}-h`} className="scroll-mt-24 pt-10">
              <h2 id={`${section.id}-h`} className="text-[24px] font-semibold tracking-[-0.02em] text-label">
                {section.title}
              </h2>
              {section.body}
            </section>
          ))}
        </div>

        <Pager page={page} />
      </article>

      <aside className="sticky top-16 hidden h-[calc(100dvh-4rem)] w-[220px] shrink-0 overflow-y-auto pt-10 thin-scroll xl:block">
        <h2 className="mb-3 text-[14px] font-semibold text-label">On this page</h2>
        <Outline page={page} active={active} />
      </aside>
    </div>
  );
}
