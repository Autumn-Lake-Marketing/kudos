import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { StatusBadge } from "@/components/shop/Status";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getNotificationSlack, getUserStore } from "@/lib/data";
import type { Person, Prize, Redemption, RedemptionStatus } from "@/lib/domain/types";
import { formatDateTime } from "@/lib/format";
import { providerFor, providerForRedemption } from "@/lib/fulfillment/registry";
import { formatDenomination } from "@/lib/points/catalogue";
import { dollarsFor, formatUsd } from "@/lib/points/math";
import { isOpen, NEXT_STATUSES, REDEMPTION_STATUSES, STATUS_LABELS } from "@/lib/points/redemptions";
import { autoApproval } from "@/lib/redemptions/auto-approve";
import { awaitsLinkDelivery, linkDeliveryBlocker } from "@/lib/redemptions/deliver";
import { checkVendorOrderAction, sendGiftCardLinkAction, transitionRedemptionAction } from "../points-actions";

export const dynamic = "force-dynamic";

const FILTERS = ["open", ...REDEMPTION_STATUSES, "all"] as const;
type Filter = (typeof FILTERS)[number];

/** The vendor that handles this redemption's next step (Tremendous for gift cards when it's on), if any. */
type Vendor = { name: string } | null;

function vendorFor(r: Redemption, prize: Prize | undefined): Vendor {
  if (!prize) return null;
  const provider = providerForRedemption(prize, r);
  return provider.automatic && provider.id !== "manual" ? { name: provider.id === "tremendous" ? "Tremendous" : provider.id } : null;
}

const VENDOR_STATE = { pending: "waiting", placed: "order completed", failed: "last attempt failed" } as const;

function VendorState({ r, timeZone }: { r: Redemption; timeZone: string }) {
  if (!r.providerStatus || r.provider === "manual") return null;
  const name = r.provider === "tremendous" ? "Tremendous" : r.provider;
  return (
    <p className={`small vendor-state vendor-${r.providerStatus}`}>
      <strong>
        {name}: {VENDOR_STATE[r.providerStatus]}
      </strong>
      {r.providerMessage ? ` · ${r.providerMessage}` : ""}
      {r.providerUpdatedAt ? <span className="muted"> · {formatDateTime(r.providerUpdatedAt, timeZone)}</span> : null}
    </p>
  );
}

function Actions({ r, prize, vendor, linkBlocker, timeZone }: { r: Redemption; prize: Prize | undefined; vendor: Vendor; linkBlocker: string | null; timeZone: string }) {
  const giftCard = prize?.type === "gift_card";
  const physical = prize?.type === "apparel";
  // A gift card is delivered by sending its code ("shipped"), so it can't skip that step.
  const steps = NEXT_STATUSES[r.status].filter((to) => !(giftCard && to === "delivered" && !r.shippedAt));
  // An open vendor order has to be checked before anything else (no decline, no second order).
  const vendorOpen = Boolean(vendor) && r.status === "approved" && (r.providerStatus === "pending" || r.providerStatus === "placed");
  const denom = prize?.denominations.find((d) => d.id === r.denominationId);
  const hidden = (to: RedemptionStatus) => (
    <>
      <input type="hidden" name="id" value={r.id} />
      <input type="hidden" name="to" value={to} />
    </>
  );
  if (vendor && vendorOpen) {
    return (
      <div className="fulfil-actions">
        <ActionForm action={checkVendorOrderAction} submitLabel={`Check ${vendor.name}`} className="inline-form">
          <input type="hidden" name="id" value={r.id} />
        </ActionForm>
        <p className="muted small">
          A {vendor.name} order is open, so this can&apos;t be declined or ordered again until it&apos;s checked. Checking never buys
          anything; once {vendor.name} completes it, it&apos;s marked ordered and the link is sent.
        </p>
      </div>
    );
  }
  // A Tremendous gift card is delivered by DMing its link; this one's link is saved but hasn't gone out.
  if (awaitsLinkDelivery(r)) {
    return (
      <div className="fulfil-actions">
        <p className="notice small">
          {r.linkDmAt
            ? `Kudos sent (or started sending) the gift card link at ${formatDateTime(r.linkDmAt, timeZone)}, but it isn't marked delivered yet. Mark it delivered if they have it; otherwise send it again.`
            : `The gift card link is saved, but Kudos hasn't confirmed it reached them in Slack${linkBlocker ? `: ${linkBlocker}` : ""}. Send it again, or mark it delivered if they already have it.`}{" "}
          It&apos;s also on their redemption page.
        </p>
        <ActionForm action={sendGiftCardLinkAction} submitLabel="Send the link" className="inline-form">
          <input type="hidden" name="id" value={r.id} />
        </ActionForm>
        <ActionForm action={transitionRedemptionAction} submitLabel="Mark delivered" variant="secondary" className="inline-form">
          {hidden("delivered")}
        </ActionForm>
      </div>
    );
  }
  return (
    <div className="fulfil-actions">
      {vendor && r.status === "approved" && denom && !denom.tremendousProductId ? (
        <p className="notice small">
          The {formatDenomination(denom.valueCents)} amount isn&apos;t linked to a {vendor.name} product yet.{" "}
          {prize ? <Link href={`/admin/prizes/${prize.id}`}>Add its product ID</Link> : null} before ordering.
        </p>
      ) : null}
      {steps.map((to) => {
        if (to === "approved") {
          return (
            <ActionForm key={to} action={transitionRedemptionAction} submitLabel="Approve">
              {hidden(to)}
            </ActionForm>
          );
        }
        if (to === "declined") {
          return (
            <ActionForm key={to} action={transitionRedemptionAction} submitLabel="Decline (return points)" variant="secondary" className="inline-form">
              {hidden(to)}
              <label className="field">
                <span>Note to them (optional)</span>
                <input name="note" maxLength={1000} placeholder="Why it can't happen" />
              </label>
            </ActionForm>
          );
        }
        if (to === "ordered" && vendor && r.providerStatus === "failed" && r.providerRef) {
          return (
            <p key={to} className="muted small">
              {vendor.name} order {r.providerRef} ended without delivering, and {vendor.name} won&apos;t take a second order for the same
              request. Decline it (the points go back) so they can request it again, or turn {vendor.name} off and buy it by hand.
            </p>
          );
        }
        if (to === "ordered" && vendor) {
          return (
            <ActionForm
              key={to}
              action={transitionRedemptionAction}
              submitLabel={`${r.providerStatus === "failed" ? "Retry the order" : "Order"} with ${vendor.name} (spends ${r.points} pts once it's done)`}
            >
              {hidden(to)}
            </ActionForm>
          );
        }
        if (to === "shipped" && vendor) {
          return (
            <ActionForm key={to} action={transitionRedemptionAction} submitLabel="Send the link" className="inline-form">
              {hidden(to)}
            </ActionForm>
          );
        }
        if (to === "ordered") {
          return (
            <ActionForm key={to} action={transitionRedemptionAction} submitLabel={`Mark ordered (spends ${r.points} pts)`} className="inline-form">
              {hidden(to)}
              <label className="field">
                <span>Order reference (optional)</span>
                <input name="providerRef" maxLength={200} placeholder="Receipt or order number" />
              </label>
            </ActionForm>
          );
        }
        if (to === "shipped") {
          return (
            <ActionForm key={to} action={transitionRedemptionAction} submitLabel={giftCard ? "Send the code" : "Mark shipped"} className="inline-form">
              {hidden(to)}
              {giftCard ? (
                <label className="field">
                  <span>Gift card code</span>
                  <input name="giftCardCode" required maxLength={500} autoComplete="off" spellCheck={false} />
                </label>
              ) : (
                <label className="field">
                  <span>Tracking link{physical ? "" : " (optional)"}</span>
                  <input name="trackingUrl" type="url" placeholder="https://…" />
                </label>
              )}
            </ActionForm>
          );
        }
        return (
          <ActionForm key={to} action={transitionRedemptionAction} submitLabel="Mark delivered" variant="secondary" className="inline-form">
            {hidden(to)}
          </ActionForm>
        );
      })}
      {r.status === "ordered" || r.status === "shipped" || r.status === "delivered" ? (
        <p className="muted small">Already ordered, so it can&apos;t be declined. Use a points adjustment if you need to give points back.</p>
      ) : null}
    </div>
  );
}

function Card({
  r,
  person,
  prize,
  rate,
  timeZone,
  slackConnected,
}: {
  r: Redemption;
  person: Person | undefined;
  prize: Prize | undefined;
  rate: number;
  timeZone: string;
  slackConnected: boolean;
}) {
  const s = r.shipping;
  const vendor = vendorFor(r, prize);
  return (
    <li className="card fulfil-card">
      <div className="fulfil-head">
        <div>
          <strong>{r.prizeName}</strong>
          {r.optionLabel ? <span className="muted"> · {r.optionLabel}</span> : null}
          <p className="muted small">
            {person?.realName ?? person?.displayName ?? "Unknown"} {person?.email ? `(${person.email})` : ""} · requested{" "}
            {formatDateTime(r.requestedAt, timeZone)} · {r.points.toLocaleString("en-US")} pts ≈ {formatUsd(dollarsFor(r.points, rate))}
          </p>
        </div>
        <StatusBadge status={r.status} />
      </div>
      <div className="fulfil-body">
        {s ? (
          <address className="address small">
            <strong>Ship to</strong>
            <br />
            {s.name}, {s.line1}
            {s.line2 ? `, ${s.line2}` : ""}, {[s.city, s.region, s.postalCode].filter(Boolean).join(" ")}, {s.country} · {s.phone}
          </address>
        ) : null}
        {r.trackingUrl ? (
          <p className="small">
            Tracking:{" "}
            <a href={r.trackingUrl} target="_blank" rel="noopener noreferrer nofollow">
              {r.trackingUrl}
            </a>
          </p>
        ) : null}
        {prize?.type === "gift_card" && r.shippedAt && !awaitsLinkDelivery(r) ? (
          <p className="small">Gift card {r.provider === "tremendous" ? "link" : "code"} sent ✓</p>
        ) : null}
        {r.providerRef ? (
          <p className="small muted">
            {r.provider === "manual" ? "Order ref" : `${r.provider === "tremendous" ? "Tremendous" : r.provider} order`}: {r.providerRef}
          </p>
        ) : null}
        <VendorState r={r} timeZone={timeZone} />
        {r.adminNote ? <p className="small">Note: {r.adminNote}</p> : null}
      </div>
      <Actions r={r} prize={prize} vendor={vendor} linkBlocker={linkDeliveryBlocker(slackConnected, person)} timeZone={timeZone} />
    </li>
  );
}

export default async function FulfillmentPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireAdminPage("/admin/redemptions");
  const requested = (await searchParams).status ?? "open";
  const filter: Filter = (FILTERS as readonly string[]).includes(requested) ? (requested as Filter) : "open";
  const store = await getUserStore();
  const [all, people, prizes, settings] = await Promise.all([
    store.listRedemptions(),
    store.listPeople(),
    store.listPrizes({ includeHidden: true }),
    store.getSettings(),
  ]);
  const shown = all
    .filter((r) => (filter === "all" ? true : filter === "open" ? isOpen(r.status) : r.status === filter))
    // Oldest open requests first, so nothing waits forever.
    .sort((a, b) => (filter === "open" ? a.requestedAt.getTime() - b.requestedAt.getTime() : b.requestedAt.getTime() - a.requestedAt.getTime()));
  const peopleById = new Map(people.map((p) => [p.id, p]));
  const prizesById = new Map(prizes.map((p) => [p.id, p]));
  const count = (f: Filter) => (f === "all" ? all.length : f === "open" ? all.filter((r) => isOpen(r.status)).length : all.filter((r) => r.status === f).length);
  const timeZone = appTimezone();
  const tremendousOn = providerFor({ type: "gift_card" }).id === "tremendous";
  const auto = autoApproval(settings, { type: "gift_card" });
  const slackConnected = getNotificationSlack() !== null;

  return (
    <main>
      <div className="toolbar">
        <h1>Redemptions</h1>
        <div className="toolbar-end">
          <a className="button secondary" href="/admin/export/redemptions">
            Export CSV
          </a>
        </div>
      </div>
      <p className="muted">
        Fulfillment is manual: approve, place the order yourself, then mark it ordered, shipped (paste the tracking link or gift card
        code) and delivered. The requester gets a Slack DM at each step.
        {tremendousOn
          ? auto.on
            ? " Gift cards are the exception: auto-approve is on, so a gift card request is ordered from Tremendous right away and its link sent to them (it's marked delivered once the DM goes out). They still show here as a record."
            : " Gift cards are the exception while Tremendous ordering is on: approve, then “Order with Tremendous” buys the card and sends them its link, and it's marked delivered once the DM goes out."
          : ""}
      </p>
      {!auto.on && auto.reason ? <p className="notice small">{auto.reason}</p> : null}
      <nav className="category-tabs" aria-label="Filter by status">
        {FILTERS.map((f) => (
          <Link key={f} href={`/admin/redemptions?status=${f}`} className={f === filter ? "chip selected" : "chip"} aria-current={f === filter ? "page" : undefined}>
            {f === "open" ? "Needs action" : f === "all" ? "All" : STATUS_LABELS[f]} <span>{count(f)}</span>
          </Link>
        ))}
      </nav>
      {shown.length === 0 ? (
        <p className="card muted empty">Nothing here{filter === "open" ? ". All caught up! 🎉" : "."}</p>
      ) : (
        <ul className="fulfil-list">
          {shown.map((r) => (
            <Card
              key={r.id}
              r={r}
              person={peopleById.get(r.personId)}
              prize={prizesById.get(r.prizeId)}
              rate={settings.dollarsPerPoint}
              timeZone={timeZone}
              slackConnected={slackConnected}
            />
          ))}
        </ul>
      )}
    </main>
  );
}
