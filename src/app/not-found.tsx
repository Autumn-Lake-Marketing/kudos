import type { Metadata } from "next";
import Link from "next/link";

/**
 * Every 404 (unknown URLs and notFound()): our own view, in the same card as "Admins only". The tab
 * comes from `metadata` only ("Kudos – Page not found", or "Kudos – Admin · Page not found" for a
 * notFound() inside an admin page), so the view never renders a <title> of its own: Next's built-in
 * 404 did, and browsers showed its "404: This page could not be found." instead of ours.
 */
export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main className="center-card">
      <div className="card narrow">
        <h1>Page not found</h1>
        <p className="muted">There&apos;s nothing at this address. The link may be old or mistyped.</p>
        <Link href="/" className="button">
          Back to Kudos
        </Link>
      </div>
    </main>
  );
}
