import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { isAdminAccess } from "@/lib/auth/authorize";
import { requireFulfilmentPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import type { PrizeType, ShippingAddress } from "@/lib/domain/types";
import { formatDate } from "@/lib/format";
import { centsText } from "@/lib/points/premium";
import { ORDER_STAGE_LABELS, ORDER_STAGES, orderQueueRows, parseOrderStage, trackingText, type OrderQueueRow } from "@/lib/premium/queue";
import { cancelDirectGiftAction, deliveredOrderAction, recordOrderAction, shipOrderAction } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Order queue" };

function Address({ a }: { a: ShippingAddress | null }) {
  if (!a) return <span className="muted">No address</span>;
  return (
    <address className="address small">
      {a.name}
      <br />
      {a.line1}
      {a.line2 ? (
        <>
          <br />
          {a.line2}
        </>
      ) : null}
      <br />
      {[a.city, a.region, a.postalCode].filter(Boolean).join(", ")}
      <br />
      {a.country}
      {a.phone ? (
        <>
          <br />
          {a.phone}
        </>
      ) : null}
    </address>
  );
}

/** `admin`: false for a rewards manager, who can't cancel a direct gift (that stays with admins). */
function OrderForms({ row, admin }: { row: OrderQueueRow; admin: boolean }) {
  const ids = (
    <>
      <input type="hidden" name="id" value={row.id} />
      <input type="hidden" name="kind" value={row.kind} />
    </>
  );
  if (row.stage === "awaiting_address") {
    return (
      <div className="small">
        <p className="muted">Waiting for them to confirm their address in Slack.</p>
        {admin ? (
          <ActionForm action={cancelDirectGiftAction} submitLabel="Cancel this gift" variant="secondary" className="row-action">
            {ids}
          </ActionForm>
        ) : null}
      </div>
    );
  }
  // To order, or marked ordered on its own page (apparel) without the order details yet.
  if (row.stage === "to_order" || (row.stage === "ordered" && !row.order)) {
    return (
      <ActionForm action={recordOrderAction} submitLabel="Mark ordered" className="order-form">
        {ids}
        <label className="field">
          <span>Order number</span>
          <input name="orderNumber" required maxLength={120} />
        </label>
        <label className="field">
          <span>Actual paid (USD, tax and shipping in)</span>
          <input name="actualPaid" required inputMode="decimal" placeholder={row.sourcing?.currentCostCents ? (row.sourcing.currentCostCents / 100).toFixed(2) : ""} />
        </label>
      </ActionForm>
    );
  }
  if (row.stage === "ordered") {
    return (
      <ActionForm action={shipOrderAction} submitLabel="Mark shipped" className="order-form">
        {ids}
        <label className="field">
          <span>Tracking link</span>
          <input name="trackingUrl" type="url" maxLength={1000} placeholder="https://" />
        </label>
        <label className="field">
          <span>Tracking number</span>
          <input name="trackingNumber" maxLength={120} />
        </label>
        <label className="field">
          <span>Carrier</span>
          <input name="trackingCarrier" maxLength={60} placeholder="UPS, USPS, FedEx…" />
        </label>
      </ActionForm>
    );
  }
  if (row.stage === "shipped") {
    return (
      <ActionForm action={deliveredOrderAction} submitLabel="Mark delivered" variant="secondary" className="row-action">
        {ids}
      </ActionForm>
    );
  }
  return null;
}

function OrderDetails({ row }: { row: OrderQueueRow }) {
  const order = row.order;
  const tracking = trackingText(row);
  const parts: React.ReactNode[] = [];
  if (order) {
    parts.push(
      <span key="order">
        Order <strong>{order.orderNumber}</strong> · paid {centsText(order.actualPaidCents)}
      </span>,
    );
  }
  if (tracking) parts.push(<span key="tracking">{tracking}</span>);
  if (row.trackingUrl) {
    parts.push(
      <a key="link" href={row.trackingUrl} target="_blank" rel="noreferrer noopener">
        Tracking ↗
      </a>,
    );
  }
  if (parts.length === 0) return null;
  return <p className="small">{parts.flatMap((p, i) => (i === 0 ? [p] : [" · ", p]))}</p>;
}

/**
 * Admin > Rewards > Order queue: approved premium gift (and apparel) requests to buy by hand, then
 * ship. Who, what, where, the buy link and today's cost; the person ordering enters the order number
 * and what we paid (admin-only), then the tracking, which the member gets in a Slack DM.
 */
export default async function OrderQueuePage({ searchParams }: { searchParams: Promise<{ stage?: string }> }) {
  // Admins and rewards managers (who see the buying details too: they place the orders).
  const user = await requireFulfilmentPage("/admin/rewards/orders");
  const admin = isAdminAccess(user.access);
  const filter = parseOrderStage((await searchParams).stage);
  const store = await getUserStore();
  const [redemptions, directGifts, prizes, people, sourcing, orders] = await Promise.all([
    store.listRedemptions({ statuses: ["approved", "ordered", "shipped", "delivered"] }),
    store.listDirectGifts(),
    store.listPrizes({ includeHidden: true }),
    store.listPeople(),
    store.listPrizeSourcing(),
    store.listGiftOrders(),
  ]);
  const prizeTypes = new Map<string, PrizeType>(prizes.map((p) => [p.id, p.type]));
  const all = orderQueueRows({ redemptions, directGifts, prizeTypes, sourcing: new Map(sourcing.map((s) => [s.prizeId, s])), orders });
  const shown = filter === "all" ? all : all.filter((r) => r.stage === filter);
  if (filter === "delivered" || filter === "all") shown.reverse();
  const peopleById = new Map(people.map((p) => [p.id, p]));
  const timeZone = appTimezone();

  return (
    <main>
      <div className="toolbar">
        <h1>Order queue</h1>
        <div className="toolbar-end">
          <Link className="button secondary" href="/admin/redemptions">
            All requests
          </Link>
        </div>
      </div>
      <p className="muted">
        Approved gifts and direct gifts to buy and ship by hand. Order it from the buy link, then enter the order number and what you paid (only admins and
        rewards managers see those). Add the tracking when it ships: they get a Slack DM with it.
      </p>
      <nav className="category-tabs" aria-label="Filter orders">
        {[...ORDER_STAGES, "all" as const].map((s) => (
          <Link key={s} href={`/admin/rewards/orders?stage=${s}`} className={s === filter ? "chip selected" : "chip"} aria-current={s === filter ? "page" : undefined}>
            {s === "all" ? "All" : ORDER_STAGE_LABELS[s]} <span>{s === "all" ? all.length : all.filter((r) => r.stage === s).length}</span>
          </Link>
        ))}
      </nav>
      {shown.length === 0 ? (
        <p className="card muted empty">Nothing here{filter === "to_order" ? ". Nothing waiting to be ordered. 🎉" : "."}</p>
      ) : (
        <ul className="order-list">
          {shown.map((row) => {
            const person = peopleById.get(row.personId);
            return (
              <li key={`${row.kind}-${row.id}`} className="card order-card">
                <div className="order-card-head">
                  <div>
                    <h2>{row.giftName}</h2>
                    <p className="muted small">
                      For <strong>{person?.realName ?? person?.displayName ?? "Unknown"}</strong> ·{" "}
                      {row.kind === "direct" ? (
                        <>
                          <span className="pill">Direct gift</span> from {row.sentBy} · sent
                        </>
                      ) : (
                        <>{row.points.toLocaleString("en-US")} points · approved</>
                      )}{" "}
                      {formatDate(row.since, timeZone)}
                    </p>
                    {row.note ? <p className="small">“{row.note}”</p> : null}
                  </div>
                  <span className="pill">{ORDER_STAGE_LABELS[row.stage]}</span>
                </div>
                <div className="order-card-body">
                  <Address a={row.shipping} />
                  <div className="small">
                    {row.sourcing?.buyUrl ? (
                      <a href={row.sourcing.buyUrl} target="_blank" rel="noreferrer noopener" className="button secondary small">
                        Buy at {row.sourcing.supplier ?? "the store"} ↗
                      </a>
                    ) : (
                      <span className="muted">No buy link yet</span>
                    )}
                    <p>
                      Cost now <strong>{centsText(row.sourcing?.currentCostCents ?? row.sourcing?.regularCostCents)}</strong>
                      {row.sourcing?.buyNote ? <span className="muted"> · {row.sourcing.buyNote}</span> : null}
                    </p>
                    <OrderDetails row={row} />
                    {row.kind === "request" ? (
                      <Link href={`/admin/redemptions/${row.id}`} prefetch={false}>Request details →</Link>
                    ) : admin ? (
                      <Link href="/admin/rewards/direct-gifts">All direct gifts →</Link>
                    ) : null}
                  </div>
                  <OrderForms row={row} admin={admin} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
