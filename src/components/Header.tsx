import Link from "next/link";
import type { AdminAccess, FulfilmentAccess } from "@/lib/auth/authorize";
import { fulfilmentAccess } from "@/lib/auth/guards";
import { isDemoMode } from "@/lib/demo";
import type { PointsConfig } from "@/lib/domain/types";
import { coachDraftsWaitingCount } from "@/lib/nav/coach-drafts-count";
import { requestsNeedingActionCount } from "@/lib/nav/requests-count";
import { adminNav, memberNav, requestsNav, type NavAccess } from "@/lib/nav/sidebar";
import { savedCollapsedGroups, sidebarUserKey } from "@/lib/nav/sidebar-server";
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
}: {
  email: string | null;
  isAdmin: boolean;
  /** Rewards shows only when points are on. */
  points?: Pick<PointsConfig, "pointsEnabled" | "leaderboardEnabled"> | null;
  /** How they're an admin (from requireAdminPage()); missing = a regular admin's items. */
  adminAccess?: AdminAccess;
  /** Who they are, when the page already checked (the admin layout); otherwise worked out here. */
  access?: FulfilmentAccess | null;
}) {
  const access: NavAccess =
    given !== undefined ? given : isAdmin ? (adminAccess ?? "admin") : (await fulfilmentAccess()) === "rewards_manager" ? "rewards_manager" : null;
  const admin = adminNav(access);
  const userKey = sidebarUserKey(email);
  const [collapsed, requestCount, coachDraftCount] = await Promise.all([
    admin.length > 0 ? savedCollapsedGroups(userKey) : Promise.resolve([]),
    // Only for someone who sees Requests; members never get the count.
    access ? requestsNeedingActionCount() : Promise.resolve(null),
    // Only for admins (the Admin section); rewards managers and members never get it.
    admin.length > 0 ? coachDraftsWaitingCount() : Promise.resolve(null),
  ]);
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
