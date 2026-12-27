import Link from "next/link";
import { notFound } from "next/navigation";
import { Header } from "@/components/Header";
import { replaceMyStatusLinkAction } from "@/app/prizes/actions";
import { StatusLinkTools } from "@/components/admin/OrderTracking";
import { getPointsWriter } from "@/lib/data";
import type { KudosStore } from "@/lib/data/store";
import { directGiftStage, ORDER_STAGE_LABELS } from "@/lib/premium/queue";
import { orderStatusUrl } from "@/lib/premium/status-link";
import { StatusBadge } from "@/components/shop/Status";
import { appTimezone } from "@/lib/config";
import { formatDate } from "@/lib/format";
import { isOpen } from "@/lib/points/redemptions";
import { getShopContext } from "@/lib/shop/context";

/**
 * Gifts an admin sent this person, once they're ordered: the name, the stage and the status link, read
 * for the person matched from the sign-in. (Members can't read direct_gifts themselves: it holds who
 * sent it and the admins' details.)
 */
async function giftsSentTo(writer: KudosStore, personId: string) {
  const gifts = (await writer.listDirectGifts({ personId, statuses: ["ordered", "shipped", "delivered"] })).slice(0, 20);
  return Promise.all(
    gifts.map(async (g) => ({
      id: g.id,
      name: g.prizeName,
      stage: directGiftStage(g)!,
      link: await orderStatusUrl(writer, { kind: "direct", id: g.id }, { personId }),
    })),
  );
}

/** My requests (Rewards → My requests at /rewards/history; /redemptions keeps working). */
export async function MyRedemptionsView({ next }: { next: "/redemptions" | "/rewards/history" }) {
  const { user, store, me, isAdmin, config, sidebar } = await getShopContext(next);
  if (!config.pointsEnabled) notFound();
  const [redemptions, gifts] = me ? await Promise.all([store.listRedemptions({ personId: me.id }), giftsSentTo(await getPointsWriter(), me.id)]) : [[], []];
  const timeZone = appTimezone();
  const open = redemptions.filter((r) => isOpen(r.status));
  const done = redemptions.filter((r) => !isOpen(r.status));

  const list = (rows: typeof redemptions) => (
    <ul className="redemption-list">
      {rows.map((r) => (
        <li key={r.id}>
          <Link href={`/redemptions/${r.id}`} prefetch={false} className="redemption-row">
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
      <Header email={user.email} isAdmin={isAdmin} sidebar={sidebar} points={config} />
      <main className="page">
        <div className="shop-head">
          <div>
            <h1>My redemptions</h1>
            <p className="muted">Everything you&apos;ve asked for, and where it is now.</p>
          </div>
          <Link href="/rewards" className="button secondary">
            Browse prizes
          </Link>
        </div>
        <nav className="category-tabs" aria-label="Rewards">
          <Link href="/rewards" className="chip">
            Shop
          </Link>
          <Link href="/rewards/history" className="chip selected" aria-current="page">
            My redemptions
          </Link>
        </nav>
        {!me ? <div className="notice">We couldn&apos;t match your sign-in email to a teammate, so there&apos;s nothing to show.</div> : null}
        {gifts.length > 0 ? (
          <section className="card">
            <h2>Gifts sent to you</h2>
            <ul className="redemption-list">
              {gifts.map((g) => (
                <li key={g.id} className="gift-row">
                  <div className="redemption-row">
                    <strong>{g.name}</strong>
                    <span className={`status-badge status-${g.stage}`}>{ORDER_STAGE_LABELS[g.stage]}</span>
                  </div>
                  {g.link ? <StatusLinkTools order={{ kind: "direct", id: g.id }} url={g.link} action={replaceMyStatusLinkAction} /> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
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
