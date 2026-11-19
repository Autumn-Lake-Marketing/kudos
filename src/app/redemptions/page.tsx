import Link from "next/link";
import { notFound } from "next/navigation";
import { Header } from "@/components/Header";
import { StatusBadge } from "@/components/shop/Status";
import { appTimezone } from "@/lib/config";
import { formatDate } from "@/lib/format";
import { isOpen } from "@/lib/points/redemptions";
import { getShopContext } from "@/lib/shop/context";

export const dynamic = "force-dynamic";

export default async function MyRedemptionsPage() {
  const { user, store, me, isAdmin, config } = await getShopContext("/redemptions");
  if (!config.pointsEnabled) notFound();
  const redemptions = me ? await store.listRedemptions({ personId: me.id }) : [];
  const timeZone = appTimezone();
  const open = redemptions.filter((r) => isOpen(r.status));
  const done = redemptions.filter((r) => !isOpen(r.status));

  const list = (rows: typeof redemptions) => (
    <ul className="redemption-list">
      {rows.map((r) => (
        <li key={r.id}>
          <Link href={`/redemptions/${r.id}`} className="redemption-row">
            <div>
              <strong>{r.prizeName}</strong>
              {r.optionLabel ? <span className="muted"> · {r.optionLabel}</span> : null}
              <p className="muted small">
                Requested {formatDate(r.requestedAt, timeZone)} · {r.points.toLocaleString("en-US")} points
                {r.status === "declined" || r.status === "cancelled" ? " (returned)" : ""}
              </p>
            </div>
            <StatusBadge redemption={r} />
          </Link>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} points={config} />
      <main className="page">
        <div className="shop-head">
          <div>
            <h1>My redemptions</h1>
            <p className="muted">Everything you&apos;ve asked for, and where it is now.</p>
          </div>
          <Link href="/prizes" className="button secondary">
            Browse prizes
          </Link>
        </div>
        {!me ? <div className="notice">We couldn&apos;t match your sign-in email to a teammate, so there&apos;s nothing to show.</div> : null}
        {me && redemptions.length === 0 ? (
          <p className="card muted empty">
            No redemptions yet. <Link href="/prizes">Find something in the prize shop</Link>.
          </p>
        ) : null}
        {open.length > 0 ? (
          <section className="card">
            <h2>In progress</h2>
            {list(open)}
          </section>
        ) : null}
        {done.length > 0 ? (
          <section className="card">
            <h2>Done</h2>
            {list(done)}
          </section>
        ) : null}
      </main>
    </>
  );
}
