import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Admins only" };

export default function NotAllowedPage() {
  return (
    <main className="center-card">
      <div className="card narrow">
        <h1>Admins only</h1>
        <p className="muted">This part of Kudos is limited to the admin team.</p>
        <Link href="/" className="button">
          Back to Kudos
        </Link>
      </div>
    </main>
  );
}
