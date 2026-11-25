"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isActivePath } from "@/lib/nav/active";
import type { NavGroup, NavItem } from "@/lib/nav/sidebar";

function matches(pathname: string | null, item: NavItem): boolean {
  return isActivePath(pathname, item.href, item.exact) || (item.also ?? []).some((p) => isActivePath(pathname, p));
}

/** The one item to light: the most specific match (so /admin/rewards/orders lights Order queue only). */
export function litHref(pathname: string | null, items: readonly NavItem[]): string | null {
  return items.filter((i) => matches(pathname, i)).sort((a, b) => b.href.length - a.href.length)[0]?.href ?? null;
}

function List({ items, lit }: { items: NavItem[]; lit: string | null }) {
  return (
    <ul className="sidebar-list">
      {items.map((i) => (
        <li key={i.href}>
          <Link href={i.href} className={i.href === lit ? "active" : undefined} aria-current={i.href === lit ? "page" : undefined}>
            {i.label}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * The left sidebar: the member items, then (admins only) the Admin section with collapsible
 * groups. The current page is lit (aria-current="page"). On a phone it's a drawer opened by the
 * header's Menu button (a CSS checkbox, so it works without JavaScript).
 */
export function Sidebar({ member, admin }: { member: NavItem[]; admin: NavGroup[] }) {
  const lit = litHref(usePathname(), [...member, ...admin.flatMap((g) => g.items)]);
  return (
    <aside className="app-sidebar" id="app-sidebar" aria-label="Sidebar">
      <nav aria-label="Main">
        <List items={member} lit={lit} />
      </nav>
      {admin.length > 0 ? (
        <nav aria-label="Admin" className="sidebar-admin">
          <p className="sidebar-heading">Admin</p>
          {admin.map((g, n) =>
            g.label ? (
              <details key={g.label} open className="sidebar-group">
                <summary>{g.label}</summary>
                <List items={g.items} lit={lit} />
              </details>
            ) : (
              <List key={`top-${n}`} items={g.items} lit={lit} />
            ),
          )}
        </nav>
      ) : null}
    </aside>
  );
}
