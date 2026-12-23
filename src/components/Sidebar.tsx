"use client";

import Link from "next/link";
import { LinkProgress } from "@/components/LinkProgress";
import { usePathname } from "next/navigation";
import { useState, type SyntheticEvent } from "react";
import { isActivePath } from "@/lib/nav/active";
import { coachDraftsBadge, requestsBadge } from "@/lib/nav/badge";
import type { NavGroup, NavItem } from "@/lib/nav/sidebar";
import { afterToggle, groupIsOpen, sidebarCookieString } from "@/lib/nav/sidebar-memory";

const pathOf = (href: string) => href.split(/[?#]/)[0]!;

/** By the link's path (Requests links to /admin/redemptions?status=needs-action), or an `also` path. */
function matches(pathname: string | null, item: NavItem): boolean {
  return isActivePath(pathname, pathOf(item.href), item.exact) || (item.also ?? []).some((p) => isActivePath(pathname, p));
}

/**
 * The one item to light: the most specific match (so /admin/rewards/orders lights Order queue
 * only). A shortcut (the main list's Requests) lights only when no other item matches, so an admin
 * on a request page sees Admin → Requests lit and a rewards manager (no Admin section) the shortcut.
 */
export function litHref(pathname: string | null, items: readonly NavItem[]): string | null {
  const hits = items.filter((i) => matches(pathname, i));
  const pool = hits.some((i) => !i.shortcut) ? hits.filter((i) => !i.shortcut) : hits;
  return [...pool].sort((a, b) => pathOf(b.href).length - pathOf(a.href).length)[0]?.href ?? null;
}

/** The counts behind the badges (null: unknown, no badge). */
export interface BadgeCounts {
  requests: number | null;
  coachDrafts: number | null;
}

function Badge({ kind, counts }: { kind: NonNullable<NavItem["badge"]>; counts: BadgeCounts }) {
  const badge = kind === "requests" ? requestsBadge(counts.requests) : coachDraftsBadge(counts.coachDrafts);
  if (!badge) return null;
  return (
    <>
      {" "}
      <span className="nav-badge" aria-hidden="true">
        {badge.text}
      </span>
      <span className="visually-hidden"> ({badge.label})</span>
    </>
  );
}

function List({ items, lit, counts }: { items: NavItem[]; lit: string | null; counts: BadgeCounts }) {
  return (
    <ul className="sidebar-list">
      {items.map((i) => (
        <li key={i.href}>
          {/* No prefetch: every page is rendered on demand, so it only cost each page view a sign-in check per link. */}
          <Link href={i.href} prefetch={false} className={i.href === lit ? "active" : undefined} aria-current={i.href === lit ? "page" : undefined}>
            {i.label}
            {i.badge ? <Badge kind={i.badge} counts={counts} /> : null}
            <LinkProgress />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * The left sidebar: the member items (plus Requests for whoever handles them), then (admins only)
 * the Admin section with collapsible groups. The current page is lit (aria-current="page"). On a
 * phone it's a drawer opened by the header's Menu button (a CSS checkbox, so it works without
 * JavaScript); it's the same element, so it remembers the same groups.
 *
 * Collapsed groups: `collapsed` comes from the `kudos_sidebar` cookie, read by Header on the
 * server, so the first HTML already has each group open or closed. A toggle updates the state and
 * writes the cookie (keyed by `userKey`; no key, nothing saved). The group holding the current page
 * is shown open without changing what's saved.
 */
export function Sidebar({
  member,
  admin,
  collapsed: saved = [],
  userKey = null,
  requestCount = null,
  coachDraftCount = null,
}: {
  member: NavItem[];
  admin: NavGroup[];
  /** The group ids saved as collapsed. */
  collapsed?: string[];
  /** The cookie's key for this person (sidebarUserKey()); null = don't save. */
  userKey?: string | null;
  /** Requests that need action, for the badge (null: unknown, no badge). */
  requestCount?: number | null;
  /** Coach drafts waiting for an admin, for their badge (null: unknown or not an admin, no badge). */
  coachDraftCount?: number | null;
}) {
  const counts: BadgeCounts = { requests: requestCount, coachDrafts: coachDraftCount };
  const pathname = usePathname();
  const lit = litHref(pathname, [...member, ...admin.flatMap((g) => g.items)]);
  const current = admin.find((g) => g.id && g.items.some((i) => i.href === lit))?.id ?? null;
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set(saved));
  // A current group they closed on this page stays closed until they go somewhere else; any
  // navigation forgets it (coming back shows the current page's group open again).
  const [closed, setClosed] = useState<{ path: string | null; id: string } | null>(null);
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    setClosed(null);
  }
  const state = { collapsed, current, closedHere: closed && closed.path === pathname ? closed.id : null };

  const onToggle = (id: string) => (event: SyntheticEvent<HTMLDetailsElement>) => {
    const next = afterToggle(id, event.currentTarget.open, state);
    if (!next.changed) return;
    setCollapsed(next.collapsed);
    setClosed(next.closedHere ? { path: pathname, id: next.closedHere } : null);
    if (userKey) {
      try {
        document.cookie = sidebarCookieString(userKey, next.collapsed, { secure: window.location.protocol === "https:" });
      } catch {
        // Cookies blocked: it still works for this page, it just isn't remembered.
      }
    }
  };

  return (
    <aside className="app-sidebar" id="app-sidebar" aria-label="Sidebar">
      <nav aria-label="Main">
        <List items={member} lit={lit} counts={counts} />
      </nav>
      {admin.length > 0 ? (
        <nav aria-label="Admin" className="sidebar-admin">
          <p className="sidebar-heading">Admin</p>
          {admin.map((g, n) =>
            g.id && g.label ? (
              <details key={g.id} open={groupIsOpen(g.id, state)} onToggle={onToggle(g.id)} className="sidebar-group" data-group={g.id}>
                <summary>{g.label}</summary>
                <List items={g.items} lit={lit} counts={counts} />
              </details>
            ) : (
              <List key={`top-${n}`} items={g.items} lit={lit} counts={counts} />
            ),
          )}
        </nav>
      ) : null}
    </aside>
  );
}
