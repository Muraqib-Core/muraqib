import type { ReactElement } from "react";
import { DOC_PAGES, PLANNED } from "../content/pages";
import { PACKAGE } from "../content/product";

interface SidebarProps {
  readonly current: string;
  /** Called after a link is followed (closes the mobile drawer). */
  readonly onNavigate?: () => void;
}

interface SidebarGroup {
  readonly title: string;
  readonly links: readonly { readonly id?: string; readonly title: string }[];
}

/** Groups in the order pages are listed, with planned pages appended to their group. */
function buildGroups(): readonly SidebarGroup[] {
  const groups = new Map<string, { id?: string; title: string }[]>();
  for (const page of DOC_PAGES) {
    const list = groups.get(page.group) ?? [];
    list.push({ id: page.id, title: page.title });
    groups.set(page.group, list);
  }
  for (const page of PLANNED) {
    const list = groups.get(page.group) ?? [];
    list.push({ title: page.title });
    groups.set(page.group, list);
  }
  return [...groups].map(([title, links]) => ({ title, links }));
}

const GROUPS = buildGroups();

/** Documentation sidebar, as in Starlight: groups of page links, the current page highlighted. */
export function Sidebar({ current, onNavigate }: SidebarProps): ReactElement {
  return (
    <nav aria-label="Documentation" className="flex h-full flex-col">
      <div className="thin-scroll flex-1 overflow-y-auto px-4 py-6">
        {GROUPS.map((group) => (
          <div key={group.title} className="mb-6 last:mb-0">
            <h2 className="px-3 pb-2 text-[14px] font-semibold text-label">{group.title}</h2>
            <ul className="space-y-px">
              {group.links.map((link) =>
                link.id ? (
                  <li key={link.id}>
                    <a
                      href={`#${link.id}`}
                      onClick={onNavigate}
                      aria-current={link.id === current ? "page" : undefined}
                      className={`block rounded-md px-3 py-1.5 text-[14.5px] transition-colors ${
                        link.id === current
                          ? "bg-accent-tint font-medium text-accent-ink"
                          : "text-secondary hover:bg-fill hover:text-label"
                      }`}
                    >
                      {link.title}
                    </a>
                  </li>
                ) : (
                  <li key={link.title}>
                    <span aria-disabled="true" className="flex items-center justify-between px-3 py-1.5 text-[14.5px] text-tertiary">
                      {link.title}
                      <span className="rounded-full border border-hairline px-1.5 text-[11px]">Soon</span>
                    </span>
                  </li>
                ),
              )}
            </ul>
          </div>
        ))}
      </div>
      <p className="border-t border-hairline px-7 py-4 text-[12px] leading-relaxed text-tertiary">
        <span className="font-mono text-secondary">{PACKAGE.name}</span> v{PACKAGE.version} · {PACKAGE.license}
      </p>
    </nav>
  );
}
