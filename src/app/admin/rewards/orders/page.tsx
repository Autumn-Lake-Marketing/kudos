import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { isAdminAccess } from "@/lib/auth/authorize";
import { requireFulfilmentPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import type { KudosStore } from "@/lib/data/store";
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
  // Keep the form's result (including "Already ordered") across refreshes. Key the
  // fields by purpose: apparel can switch to tracking without changing stage, and
  // React must never reuse an input containing the private order number or cost.
  if (row.stage === "to_order" || (row.stage === "ordered" && !row.order)) {
    return (
      <ActionForm action={recordOrderAction} submitLabel="Mark ordered" className="order-form">
        {ids}
        <p className="small muted">Only admins and rewards managers see the order number and cost. Add tracking after ordering.</p>
        <label key="orderNumber" className="field">
          <span>Order number</span>
          <input name="orderNumber" required maxLength={120} />
        </label>
        <label key="actualPaid" className="field">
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
        <p className="small muted">
          Add a shareable tracking link or tracking number. For Amazon, use the shipment details from Track package.
          The recipient gets these details in Slack. Keep private order links out.
        </p>
        <label key="trackingUrl" className="field">
          <span>Tracking link</span>
          <input name="trackingUrl" type="url" maxLength={1000} placeholder="https://" />
        </label>
        <label key="trackingNumber" className="field">
          <span>Tracking number</span>
          <input name="trackingNumber" maxLength={120} />
        </label>
        <label key="trackingCarrier" className="field">
          <span>Carrier</span>
          <input name="trackingCarrier" maxLength={60} list="shipping-carriers" placeholder="Amazon, UPS, USPS, FedEx…" />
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

async function fullQueue(store: KudosStore) {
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
  return { all, people };
}

/** Scope the read as well as the display. A missing or malformed request never opens other orders. */
async function oneRequest(store: KudosStore, id: string | string[]) {
  const empty = { all: [], people: [] };
  if (typeof id !== "string" || !id) return empty;
  const r = await store.getRedemption(id);
  if (!r) return empty;
  const [person, prize, source, orders] = await Promise.all([
    store.getPerson(r.personId),
    store.getPrize(r.prizeId),
    store.getPrizeSourcing(r.prizeId),
    store.listGiftOrders({ redemptionIds: [r.id] }),
  ]);
  if (!prize) return empty;
  const all = orderQueueRows({
    redemptions: [r], directGifts: [], orders,
    prizeTypes: new Map([[prize.id, prize.type]]),
    sourcing: new Map(source ? [[prize.id, source]] : []),
  });
  return { all, people: person ? [person] : [] };
}

/**
 * Admin > Rewards > Order queue: approved premium gift (and apparel) requests to buy by hand, then
 * ship. Who, what, where, the buy link and today's cost; the person ordering enters the order number
 * and what we paid (admins and rewards managers only), then the tracking, which the member gets in a Slack DM.
 */
export default async function OrderQueuePage({ searchParams }: { searchParams: Promise<{ stage?: string; request?: string | string[] }> }) {
  // Admins and rewards managers (who see the buying details too: they place the orders).
  const user = await requireFulfilmentPage("/admin/rewards/orders");
  const admin = isAdminAccess(user.access);
  const { stage, request } = await searchParams;
  const focused = request !== undefined;
  const filter = focused ? "all" : parseOrderStage(stage);
  const store = await getUserStore();
  const { all, people } = request === undefined ? await fullQueue(store) : await oneRequest(store, request);
  const shown = filter === "all" ? all : all.filter((r) => r.stage === filter);
  if (filter === "delivered" || filter === "all") shown.reverse();
  const peopleById = new Map(people.map((p) => [p.id, p]));
  const timeZone = appTimezone();

  return (
    <main className="orders-page">
      <div className="toolbar">
        <h1>Order queue</h1>
        <div className="toolbar-end">
          {focused ? <Link className="button secondary" prefetch={false} href="/admin/rewards/orders?stage=all">All orders</Link> : null}
          <Link className="button secondary" prefetch={false} href="/admin/redemptions">
            All requests
          </Link>
        </div>
      </div>
      {focused ? (
        <p className="muted">Showing only the order for this request.</p>
      ) : (
        <>
          <p className="muted">Buy each gift from the store, record the order and add tracking when it ships.</p>
          <nav className="category-tabs" aria-label="Filter orders">
            {[...ORDER_STAGES, "all" as const].map((s) => (
              <Link key={s} prefetch={false} href={`/admin/rewards/orders?stage=${s}`} className={s === filter ? "chip selected" : "chip"} aria-current={s === filter ? "page" : undefined}>
                {s === "all" ? "All" : ORDER_STAGE_LABELS[s]} <span>{s === "all" ? all.length : all.filter((r) => r.stage === s).length}</span>
              </Link>
            ))}
          </nav>
        </>
      )}
      <datalist id="shipping-carriers">
        {["Amazon", "UPS", "USPS", "FedEx"].map((carrier) => <option key={carrier} value={carrier} />)}
      </datalist>
      {shown.length === 0 ? (
        <p className="card muted empty">{focused ? "No order found for this request." : filter === "to_order" ? "Nothing here. Nothing waiting to be ordered. 🎉" : "Nothing here."}</p>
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
                      <Link href={`/admin/redemptions/${row.id}`} prefetch={false}>View request →</Link>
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
