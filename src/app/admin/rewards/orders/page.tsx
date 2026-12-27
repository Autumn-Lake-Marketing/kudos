import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { CopyButton } from "@/components/CopyButton";
import { OrderDmStates, OrderIds, StatusLinkTools, TrackingFields } from "@/components/admin/OrderTracking";
import { PurchaseFields } from "@/components/admin/PurchaseFields";
import { formatPhone, fullAddressText, instructionRows, instructionsText, needsAddressCare, NOT_PROVIDED, unitText, VALIDATION_LABELS } from "@/lib/address/delivery";
import { isAdminAccess } from "@/lib/auth/authorize";
import { requireFulfilmentPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getPointsWriter, getUserStore } from "@/lib/data";
import type { KudosStore } from "@/lib/data/store";
import type { OrderClaim, Person, ShippingAddress } from "@/lib/domain/types";
import { formatDate, formatDateTime } from "@/lib/format";
import { centsText } from "@/lib/points/premium";
import { knownCost, overPriceCents, overPriceText } from "@/lib/premium/price-value";
import { canRetryDm, needsPurchase, ORDER_STAGE_LABELS, ORDER_STAGES, orderQueueRows, parseOrderStage, trackingText, type OrderQueueRow } from "@/lib/premium/queue";
import { orderStatusUrl, statusUrl } from "@/lib/premium/status-link";
import { trackingLink, trackingLinkLabel } from "@/lib/premium/tracking";
import { cancelDirectGiftAction, claimOrderAction, deliveredOrderAction, recordOrderAction, releaseOrderAction, shipOrderAction } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Order queue" };

/** One detail, its text (which can always be selected) and its copy button. */
function Detail({ label, value, text }: { label: string; value: string | null | undefined; text?: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <span className="detail-text">{value ?? text ?? NOT_PROVIDED}</span>
        {value ? <CopyButton text={value} what={label} /> : null}
      </dd>
    </div>
  );
}

/** Everything needed to have it delivered. Older orders say "Not provided" for what they never had. */
function Delivery({ a }: { a: ShippingAddress | null }) {
  if (!a) return <p className="muted small">No address</p>;
  return (
    <div className="order-delivery small">
      {needsAddressCare(a) ? (
        <p className="pill warn address-flag">{a.validation ? VALIDATION_LABELS[a.validation] : "Address never checked (an older order)"}</p>
      ) : (
        <p className="muted">{VALIDATION_LABELS.confirmed}</p>
      )}
      <div className="copy-all">
        <CopyButton text={fullAddressText(a)} label="Copy full address" />
        <CopyButton text={instructionsText(a)} label="Copy delivery instructions" />
      </div>
      <dl className="delivery-facts">
        <Detail label="Full name" value={a.name} />
        <Detail label="Phone number" value={a.phone ? formatPhone(a.phone) : null} />
        <Detail label="Address line 1" value={a.line1} />
        <Detail label="Address line 2" value={a.line2} text={unitText(a)} />
        <Detail label="City" value={a.city} />
        <Detail label="State" value={a.region} />
        <Detail label="ZIP code" value={a.postalCode} />
        <Detail label="Country" value={a.country} />
        {instructionRows(a).map((r) => (
          <Detail key={r.label} label={r.label} value={r.value} text={r.text} />
        ))}
      </dl>
    </div>
  );
}

interface Viewer {
  email: string;
  /** False for a rewards manager, who can't cancel a direct gift or release someone else's claim. */
  admin: boolean;
}

const mine = (claim: OrderClaim | null, viewer: Viewer) => claim !== null && claim.claimedBy === viewer.email.trim().toLowerCase();

/** "Release": whoever has it (or a full admin) says nothing was bought. */
function Release({ row, own }: { row: OrderQueueRow; own: boolean }) {
  return (
    <details className="order-more small">
      <summary>{own ? "Not buying it after all?" : "Release their claim"}</summary>
      <ActionForm action={releaseOrderAction} submitLabel="Release it" variant="secondary" className="row-action">
        <OrderIds order={row} />
        <label className="check">
          <input type="checkbox" name="nothingBought" required /> {own ? "I haven't bought it" : "I checked with them: nothing was bought"}
        </label>
      </ActionForm>
    </details>
  );
}

/**
 * The order's next step. The step's form stays in one place as the order moves on, so its result ("Already
 * ordered by…") stays on the card across refreshes. Its fields are keyed by what they're for: an apparel
 * order can go from its purchase to its tracking without changing stage, and React must never reuse an
 * input that held the private order number or cost.
 */
function OrderForms({ row, viewer, claimant, timeZone }: { row: OrderQueueRow; viewer: Viewer; claimant: string | null; timeZone: string }) {
  if (row.stage === "awaiting_address") {
    return (
      <div className="small">
        <p className="muted">Waiting for them to confirm their address in Slack.</p>
        {viewer.admin ? <CancelGift row={row} /> : null}
      </div>
    );
  }
  const own = mine(row.claim, viewer);
  if (needsPurchase(row) && row.claim && !own) {
    return (
      <div className="order-step">
        <p className="notice small">
          <strong>{claimant}</strong> is buying this one. Claimed {formatDateTime(row.claim.claimedAt, timeZone)}, so don&apos;t order it too.
        </p>
        {viewer.admin ? <Release row={row} own={false} /> : null}
      </div>
    );
  }
  let step: { key: string; action: typeof recordOrderAction; label: string; variant?: "secondary"; intro?: React.ReactNode; fields: React.ReactNode; after?: React.ReactNode } | null = null;
  if (needsPurchase(row) && !row.claim) {
    step = {
      key: "claim",
      action: claimOrderAction,
      label: "Claim it to buy it",
      intro: <p className="small muted">Claim it before you buy, so nobody else orders it too. Then record the purchase here.</p>,
      fields: null,
      after: row.kind === "direct" && viewer.admin && row.stage === "to_order" ? <CancelGift row={row} /> : null,
    };
  } else if (needsPurchase(row)) {
    step = {
      key: "purchase",
      action: recordOrderAction,
      label: "Mark ordered",
      intro: (
        <p className="small muted">
          Yours to buy since {formatDateTime(row.claim!.claimedAt, timeZone)}. Only admins and rewards managers see the store, order number and cost.
        </p>
      ),
      fields: <PurchaseFields valueCents={row.valueCents} basis={row.kind === "direct" ? "The gift's current points" : `${row.points.toLocaleString("en-US")} points`} />,
      after: <Release row={row} own />,
    };
  } else if (row.stage === "ordered") {
    step = { key: "ship", action: shipOrderAction, label: "Mark shipped", fields: <TrackingFields /> };
  } else if (row.stage === "shipped") {
    step = {
      key: "deliver",
      action: deliveredOrderAction,
      label: "Mark delivered",
      variant: "secondary",
      fields: null,
      after: (
        <details className="order-more small">
          <summary>Correct the tracking</summary>
          <ActionForm key={`${row.trackingCarrier}|${row.trackingNumber}|${row.trackingUrl}`} action={shipOrderAction} submitLabel="Replace the tracking" variant="secondary" className="order-form">
            <OrderIds order={row} />
            <TrackingFields saved={{ carrier: row.trackingCarrier, number: row.trackingNumber, url: row.trackingUrl }} />
          </ActionForm>
        </details>
      ),
    };
  }
  if (!step) return null;
  return (
    <div className="order-step">
      <div>{step.intro}</div>
      <ActionForm action={step.action} submitLabel={step.label} variant={step.variant} className="order-form">
        <OrderIds order={row} />
        <div key={step.key}>{step.fields}</div>
      </ActionForm>
      <div>{step.after}</div>
    </div>
  );
}

function CancelGift({ row }: { row: OrderQueueRow }) {
  return (
    <ActionForm action={cancelDirectGiftAction} submitLabel="Cancel this gift" variant="secondary" className="row-action">
      <OrderIds order={row} />
    </ActionForm>
  );
}

/** Where to buy it and what it should cost, against what its points are worth. */
function Buying({ row }: { row: OrderQueueRow }) {
  const s = row.sourcing;
  const cost = knownCost(s);
  const over = cost && row.valueCents !== null ? overPriceCents(cost.cents, row.valueCents) : 0;
  return (
    <>
      <div className="buy-links">
        {s?.buyUrl ? (
          <a href={s.buyUrl} target="_blank" rel="noreferrer noopener" className="button secondary small">
            Buy at {s.supplier ?? "the store"} ↗
          </a>
        ) : (
          <span className="muted">No buy link yet</span>
        )}
        {s?.backupBuyUrl ? (
          <a href={s.backupBuyUrl} target="_blank" rel="noreferrer noopener" className="button secondary small">
            Backup: {s.backupSupplier ?? "another store"} ↗
          </a>
        ) : null}
      </div>
      <p>
        Cost now <strong>{centsText(s?.currentCostCents ?? s?.regularCostCents)}</strong>
        {(s?.shippingCents ?? null) !== null ? ` + ${s!.shippingCents === 0 ? "free" : centsText(s!.shippingCents)} shipping` : ""}
        {s?.buyNote ? <span className="muted"> · {s.buyNote}</span> : null}
      </p>
      <p>
        Points value <strong>{centsText(row.valueCents)}</strong>{" "}
        <span className="muted">
          ({row.kind === "direct" ? "the gift's current points; a direct gift costs none" : `${row.points.toLocaleString("en-US")} points`} at 10 points = $1)
        </span>
      </p>
      {needsPurchase(row) && over > 0 && row.valueCents !== null ? (
        <p className="price-over">
          The known cost ({centsText(cost!.cents)}
          {cost!.withShipping ? " with shipping" : ""}) is {centsText(over)} more than its points are worth.
        </p>
      ) : null}
    </>
  );
}

function OrderDetails({ row }: { row: OrderQueueRow }) {
  const order = row.order;
  const tracking = trackingText(row);
  const link = trackingLink(row);
  return (
    <>
      {order ? (
        <p>
          {order.retailer ? <>Bought at {order.retailer} · </> : null}Order <strong>{order.orderNumber}</strong> · paid {centsText(order.actualPaidCents)}
          {order.overPriceAckBy ? <span className="muted"> · {overPriceText(order.actualPaidCents - (order.pointsValueCents ?? 0), order.pointsValueCents ?? 0)}</span> : null}
        </p>
      ) : null}
      {tracking || link ? (
        <p>
          {tracking}
          {tracking && link ? " · " : null}
          {link ? (
            <a href={link} target="_blank" rel="noreferrer noopener">
              {trackingLinkLabel(row)} ↗
            </a>
          ) : null}
        </p>
      ) : null}
    </>
  );
}

interface QueueData {
  all: OrderQueueRow[];
  people: Person[];
  /** Status page links by order id. */
  links: Map<string, string | null>;
}

/** `writer`: the service role, after the page's check (the links and DM records aren't readable any other way). */
async function fullQueue(store: KudosStore, writer: KudosStore, now: Date): Promise<QueueData> {
  const [redemptions, directGifts, prizes, people, sourcing, orders] = await Promise.all([
    store.listRedemptions({ statuses: ["approved", "ordered", "shipped", "delivered"] }),
    store.listDirectGifts(),
    store.listPrizes({ includeHidden: true }),
    store.listPeople(),
    store.listPrizeSourcing(),
    store.listGiftOrders(),
  ]);
  const queue = { redemptions, directGifts, orders, now, prizes: new Map(prizes.map((p) => [p.id, p])), sourcing: new Map(sourcing.map((s) => [s.prizeId, s])) };
  const rows = orderQueueRows(queue);
  const ids = idsOf(rows.filter(isPlaced));
  const [claims, dms, tokens] = await Promise.all([store.listOrderClaims(idsOf(rows.filter(needsPurchase))), writer.listOrderDms(ids), writer.listStatusLinks(ids)]);
  return { all: orderQueueRows({ ...queue, claims, dms }), people, links: new Map([...tokens].map(([id, token]) => [id, statusUrl(token)])) };
}

/** Ordered or further: it can have a status link and DMs. */
const isPlaced = (r: OrderQueueRow) => r.stage === "ordered" || r.stage === "shipped" || r.stage === "delivered";

const idsOf = (rows: readonly OrderQueueRow[]) => ({
  redemptionIds: rows.filter((r) => r.kind === "request").map((r) => r.id),
  directGiftIds: rows.filter((r) => r.kind === "direct").map((r) => r.id),
});

/** Scope the read as well as the display. A missing or malformed request never opens other orders. */
async function oneRequest(store: KudosStore, writer: KudosStore, id: string | string[], now: Date): Promise<QueueData> {
  const empty = { all: [], people: [], links: new Map() };
  if (typeof id !== "string" || !id) return empty;
  const r = await store.getRedemption(id);
  if (!r) return empty;
  const [person, prize, source, orders, claims, dms] = await Promise.all([
    store.getPerson(r.personId),
    store.getPrize(r.prizeId),
    store.getPrizeSourcing(r.prizeId),
    store.listGiftOrders({ redemptionIds: [r.id] }),
    store.listOrderClaims({ redemptionIds: [r.id], directGiftIds: [] }),
    writer.listOrderDms({ redemptionIds: [r.id], directGiftIds: [] }),
  ]);
  if (!prize) return empty;
  const all = orderQueueRows({
    redemptions: [r], directGifts: [], orders, claims, dms, now,
    prizes: new Map([[prize.id, prize]]),
    sourcing: new Map(source ? [[prize.id, source]] : []),
  });
  const claimant = claims[0]?.claimedByPersonId ? await store.getPerson(claims[0].claimedByPersonId) : null;
  // Opening an order from before status links makes its link (and sends nothing).
  const link = all.some(isPlaced) ? await orderStatusUrl(writer, { kind: "request", id: r.id }) : null;
  return { all, people: [person, claimant].filter((p): p is Person => p !== null), links: new Map([[r.id, link]]) };
}

/**
 * Admin > Rewards > Order queue: approved premium gift (and apparel) requests, and direct gifts, to buy
 * by hand and ship. Someone claims one, buys it wherever is best (ideally with the Kudos card), records
 * the store, order number and price, then the tracking. The recipient gets a Slack DM at each step, with
 * a status link they can forward. Only admins and rewards managers see any of this page.
 */
export default async function OrderQueuePage({ searchParams }: { searchParams: Promise<{ stage?: string; request?: string | string[] }> }) {
  // Admins and rewards managers (who see the buying details too: they place the orders).
  const user = await requireFulfilmentPage("/admin/rewards/orders");
  const viewer: Viewer = { email: user.email, admin: isAdminAccess(user.access) };
  const { stage, request } = await searchParams;
  const focused = request !== undefined;
  const filter = focused ? "all" : parseOrderStage(stage);
  const store = await getUserStore();
  const writer = await getPointsWriter();
  const now = new Date();
  const { all, people, links } = request === undefined ? await fullQueue(store, writer, now) : await oneRequest(store, writer, request, now);
  const shown = filter === "all" ? all : all.filter((r) => r.stage === filter);
  if (filter === "delivered" || filter === "all") shown.reverse();
  const peopleById = new Map(people.map((p) => [p.id, p]));
  const nameOf = (claim: OrderClaim | null) => {
    if (!claim) return null;
    const p = claim.claimedByPersonId ? peopleById.get(claim.claimedByPersonId) : undefined;
    return p?.realName ?? p?.displayName ?? claim.claimedBy;
  };
  const timeZone = appTimezone();
  // An order leaves its tab as it moves on, so a DM that failed is said here too, on every tab.
  const unsent = focused ? [] : all.flatMap((r) => r.dms.filter((dm) => canRetryDm(dm, now)).map((dm) => ({ ...r, dmStage: dm.stage })));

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
          <p className="muted">Claim a gift, buy it from any store (ideally with the Kudos card), record the purchase, then add the tracking when it ships.</p>
          <nav className="category-tabs" aria-label="Filter orders">
            {[...ORDER_STAGES, "all" as const].map((s) => (
              <Link key={s} prefetch={false} href={`/admin/rewards/orders?stage=${s}`} className={s === filter ? "chip selected" : "chip"} aria-current={s === filter ? "page" : undefined}>
                {s === "all" ? "All" : ORDER_STAGE_LABELS[s]} <span>{s === "all" ? all.length : all.filter((r) => r.stage === s).length}</span>
              </Link>
            ))}
          </nav>
        </>
      )}
      {unsent.length > 0 ? (
        <div className="notice small" role="status">
          <strong>{unsent.length === 1 ? "A Slack DM didn't go out." : `${unsent.length} Slack DMs didn't go out.`}</strong> Open the order to send it again:{" "}
          {unsent.map((r, i) => (
            <span key={`${r.id}-${r.dmStage}`}>
              {i > 0 ? ", " : ""}
              <Link prefetch={false} href={r.kind === "request" ? `/admin/rewards/orders?request=${r.id}` : `/admin/rewards/orders?stage=${r.stage}`}>
                {r.giftName} ({ORDER_STAGE_LABELS[r.dmStage].toLowerCase()})
              </Link>
            </span>
          ))}
        </div>
      ) : null}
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
                    <h2>
                      {row.giftName}
                      {row.optionLabel ? <span className="muted"> · {row.optionLabel}</span> : null}
                    </h2>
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
                  <span className="pill">{ORDER_STAGE_LABELS[row.stage]}{needsPurchase(row) && row.claim ? " · claimed" : ""}</span>
                </div>
                <div className="order-card-body">
                  <Delivery a={row.shipping} />
                  <div className="small order-facts">
                    <Buying row={row} />
                    <OrderDetails row={row} />
                    <OrderDmStates order={row} dms={row.dms} now={now} timeZone={timeZone} />
                    {isPlaced(row) ? <StatusLinkTools order={row} url={links.get(row.id) ?? null} /> : null}
                    {row.kind === "request" ? (
                      <Link href={`/admin/redemptions/${row.id}`} prefetch={false}>View request →</Link>
                    ) : viewer.admin ? (
                      <Link href="/admin/rewards/direct-gifts">All direct gifts →</Link>
                    ) : null}
                  </div>
                  <OrderForms row={row} viewer={viewer} claimant={nameOf(row.claim)} timeZone={timeZone} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
