import Link from "next/link";
import type { AdminAccess, FulfilmentAccess } from "@/lib/auth/authorize";
import { isDemoMode } from "@/lib/demo";
import type { PointsConfig } from "@/lib/domain/types";
import { loadSidebar, type SidebarData } from "@/lib/nav/header";
import { memberNav, requestsNav } from "@/lib/nav/sidebar";
import { Sidebar } from "./Sidebar";

/**
 * The top bar (brand, who's signed in, sign out, and the phone's Menu button) and the left
 * sidebar. Members get Home, Rewards, Feedback, Challenges and Celebrations; admins also get
 * Requests (with the badge of requests that need action, counted here on the server) and the Admin
 * section (with the badge of Coach drafts waiting, also counted here). A rewards manager gets Requests, the Order queue and Overview, no Admin section (looked up here when the
 * page didn't say). Super-only items need `adminAccess` saying owner or super admin (without it, an
 * admin gets the regular admin items: fail closed). The Admin groups someone collapsed come from
 * their `kudos_sidebar` cookie, so they're drawn closed in the first HTML.
 */
export async function Header({
  email,
  isAdmin,
  points = null,
  adminAccess,
  access: given,
  sidebar,
}: {
  email: string | null;
  isAdmin: boolean;
  /** Rewards shows only when points are on. */
  points?: Pick<PointsConfig, "pointsEnabled" | "leaderboardEnabled"> | null;
  /** How they're an admin (from requireAdminPage()); missing = a regular admin's items. */
  adminAccess?: AdminAccess;
  /** Who they are, when the page already checked (the admin layout); otherwise worked out here. */
  access?: FulfilmentAccess | null;
  sidebar?: SidebarData;
}) {
  const { access, admin, userKey, collapsed, requestCount, coachDraftCount } =
    sidebar ?? await loadSidebar(email, isAdmin, given !== undefined ? given : isAdmin ? adminAccess : undefined);
  return (
    <>
      <input type="checkbox" id="sidebar-toggle" className="sidebar-toggle" aria-label="Show the menu" />
      <header className="site-header">
        <div className="site-header-inner">
          <label htmlFor="sidebar-toggle" className="sidebar-open button ghost small" aria-controls="app-sidebar">
            <span aria-hidden="true">☰</span> Menu
          </label>
          <Link href="/" prefetch={false} className="brand">
            <span aria-hidden="true">🎉</span> Kudos
          </Link>
          <div className="site-user">
            {isDemoMode() ? <span className="pill warn">Demo data</span> : null}
            <span className="muted small">{email}</span>
            <form action="/auth/signout" method="post">
              <button type="submit" className="button ghost small">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <Sidebar member={[...memberNav(points), ...requestsNav(access)]} admin={admin} collapsed={collapsed} userKey={admin.length > 0 ? userKey : null} requestCount={requestCount} coachDraftCount={coachDraftCount} />
    </>
  );
}
