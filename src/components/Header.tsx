import Link from "next/link";
import { isDemoMode } from "@/lib/demo";
import { NavLink } from "./NavLink";
import type { PointsConfig } from "@/lib/domain/types";

export function Header({
  email,
  isAdmin,
  points = null,
}: {
  email: string | null;
  isAdmin: boolean;
  /** Shop links show only when points are on (and the leaderboard only when it's on too). */
  points?: Pick<PointsConfig, "pointsEnabled" | "leaderboardEnabled"> | null;
}) {
  return (
    <header className="site-header">
      <div className="site-header-inner">
        <Link href="/" className="brand">
          <span aria-hidden="true">🎉</span> Kudos
        </Link>
        <nav className="site-nav" aria-label="Main">
          <NavLink href="/" exact>
            Home
          </NavLink>
          {points?.pointsEnabled ? (
            <>
              <NavLink href="/prizes">Prizes</NavLink>
              <NavLink href="/redemptions">My redemptions</NavLink>
              {points.leaderboardEnabled ? <NavLink href="/leaderboard">Leaderboard</NavLink> : null}
            </>
          ) : null}
          {isAdmin ? <NavLink href="/admin">Admin</NavLink> : null}
        </nav>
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
  );
}
