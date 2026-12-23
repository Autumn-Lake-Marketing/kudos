import Link from "next/link";
import { fulfilmentAccess } from "@/lib/auth/guards";
import { isDemoMode } from "@/lib/demo";
import type { PointsConfig } from "@/lib/domain/types";
import { loadSidebar, type SidebarData } from "@/lib/nav/header";
import { memberNav, requestsNav } from "@/lib/nav/sidebar";
import { Sidebar } from "./Sidebar";

/** Pages pass their checked navigation data. Standalone renders default to regular
 * admin links at most, with no super-admin options. */
export async function Header({
  email,
  isAdmin,
  points = null,
  sidebar,
}: {
  email: string | null;
  isAdmin: boolean;
  /** Rewards shows only when points are on. */
  points?: Pick<PointsConfig, "pointsEnabled" | "leaderboardEnabled"> | null;
  sidebar?: SidebarData;
}) {
  const { access, admin, userKey, collapsed, requestCount, coachDraftCount } =
    sidebar ?? await loadSidebar(email, isAdmin ? "admin" : (await fulfilmentAccess()) === "rewards_manager" ? "rewards_manager" : null);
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
