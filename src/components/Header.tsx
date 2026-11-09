import Link from "next/link";
import { isDemoMode } from "@/lib/demo";

export function Header({ email, isAdmin }: { email: string | null; isAdmin: boolean }) {
  return (
    <header className="site-header">
      <div className="site-header-inner">
        <Link href="/" className="brand">
          <span aria-hidden="true">🎉</span> Kudos
        </Link>
        <nav className="site-nav" aria-label="Main">
          <Link href="/">Home</Link>
          {isAdmin ? <Link href="/admin">Admin</Link> : null}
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
