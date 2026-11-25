import Link from "next/link";
import type { AdminAccess } from "@/lib/auth/authorize";
import { isDemoMode } from "@/lib/demo";
import type { PointsConfig } from "@/lib/domain/types";
import { adminNav, memberNav } from "@/lib/nav/sidebar";
import { Sidebar } from "./Sidebar";

/**
 * The top bar (brand, who's signed in, sign out, and the phone's Menu button) and the left
 * sidebar. Members get Home, Rewards and Feedback; admins also get the Admin section. Super-only
 * items need `adminAccess` saying owner or super admin (without it, an admin gets the regular
 * admin items: fail closed).
 */
export function Header({
  email,
  isAdmin,
  points = null,
  adminAccess,
}: {
  email: string | null;
  isAdmin: boolean;
  /** Rewards shows only when points are on. */
  points?: Pick<PointsConfig, "pointsEnabled" | "leaderboardEnabled"> | null;
  /** How they're an admin (from requireAdminPage()); missing = a regular admin's items. */
  adminAccess?: AdminAccess;
}) {
  const admin = isAdmin ? adminNav(adminAccess ?? "admin") : [];
  return (
    <>
      <input type="checkbox" id="sidebar-toggle" className="sidebar-toggle" aria-label="Show the menu" />
      <header className="site-header">
        <div className="site-header-inner">
          <label htmlFor="sidebar-toggle" className="sidebar-open button ghost small" aria-controls="app-sidebar">
            <span aria-hidden="true">☰</span> Menu
          </label>
          <Link href="/" className="brand">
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
      <Sidebar member={memberNav(points)} admin={admin} />
    </>
  );
}
