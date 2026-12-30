import { DeliverySummary } from "@/components/address/DeliverySummary";
import { isQueuePrize, trackingText } from "@/lib/premium/queue";
import { trackingLink, trackingLinkLabel } from "@/lib/premium/tracking";
import Link from "next/link";
import { LinkProgress } from "@/components/LinkProgress";
import { ActionForm } from "@/components/ActionForm";
import { checkVendorOrderAction, redeemRedemptionAction, sendGiftCardLinkAction, transitionRedemptionAction } from "@/app/admin/points-actions";
import type { Prize, Redemption, RedemptionStatus } from "@/lib/domain/types";
import { formatDateTime } from "@/lib/format";
import { providerForRedemption } from "@/lib/fulfillment/registry";
import { formatDenomination } from "@/lib/points/catalogue";
import { answersText } from "@/lib/points/amounts";
import { AUTO_APPROVER, MANUAL_NOTE, NEXT_STATUSES, REDEEM_LABEL, redeemsInOneStep } from "@/lib/points/redemptions";
import { awaitsLinkDelivery } from "@/lib/redemptions/deliver";
import { ORDER_IN_QUEUE_TEXT, SHIP_IN_QUEUE_TEXT } from "@/lib/redemptions/queue";

/**
 * One redemption's details and actions, for Admin > Redemptions > a redemption. The list shows
 * only the next step (src/lib/redemptions/queue.ts); every action lives here.
 */

/** This only opens the order form. Neither navigation nor an approval places an order. */
export function OrderButton({ request }: { request: Pick<Redemption, "id" | "status"> }) {
  return (
    <Link className="button primary order-button" href={`/admin/rewards/orders?request=${encodeURIComponent(request.id)}`} prefetch={false}>
      {request.status === "approved" ? ORDER_IN_QUEUE_TEXT : SHIP_IN_QUEUE_TEXT}
      <span aria-hidden="true">→</span>
      <LinkProgress />
    </Link>
  );
}

/** The vendor that handles this redemption's next step (Tremendous for gift cards when it's on), if any. */
export type Vendor = { name: string } | null;

export function vendorFor(r: Pick<Redemption, "status" | "provider" | "providerStatus">, prize: Pick<Prize, "type"> | undefined): Vendor {
  if (!prize) return null;
  const provider = providerForRedemption(prize, r);
  return provider.automatic && provider.id !== "manual" ? { name: provider.id === "tremendous" ? "Tremendous" : provider.id } : null;
}

const VENDOR_STATE = { pending: "waiting", placed: "order completed", failed: "last attempt failed" } as const;

export function VendorState({ r, timeZone }: { r: Redemption; timeZone: string }) {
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

/**
 * Every next step for one redemption (its page shows these). `admin`: false for a rewards manager,
 * who gets no links or advice for admin-only pages (the prize editor, points adjustments).
 */
export function RedemptionActions({
  r,
  prize,
  vendor,
  linkBlocker,
  admin = true,
  buyer = null,
}: {
  r: Redemption;
  prize: Prize | undefined;
  vendor: Vendor;
  linkBlocker: string | null;
  admin?: boolean;
  /** Who claimed it in the Order queue and is buying it now: until they release it, it can't be declined. */
  buyer?: string | null;
}) {
  const giftCard = prize?.type === "gift_card";
  // A gift card is delivered by sending its code ("shipped"), so it can't skip that step.
  const steps = NEXT_STATUSES[r.status].filter((to) => !(giftCard && to === "delivered" && !r.shippedAt));
  // An open vendor order has to be checked before anything else (no decline, no second order).
  const vendorOpen = Boolean(vendor) && r.status === "approved" && (r.providerStatus === "pending" || r.providerStatus === "placed");
  const denom = prize?.denominations.find((d) => d.id === r.denominationId);
  // A custom prize or donation: an admin hands it over, then marks it redeemed in one step.
  const oneStep = redeemsInOneStep(prize?.type) && !vendor;
  const hidden = (to: RedemptionStatus) => (
    <>
      <input type="hidden" name="id" value={r.id} />
      <input type="hidden" name="to" value={to} />
      {/* The status this page showed: a Decline drawn for a waiting request stays a decision, even if someone approved it meanwhile. */}
      <input type="hidden" name="from" value={r.status} />
    </>
  );
  // The vendor was turned off with its order still open: nothing to do here but turn it back on.
  if (!vendor && r.status === "approved" && r.provider !== "manual" && (r.providerStatus === "pending" || r.providerStatus === "placed")) {
    const name = r.provider.charAt(0).toUpperCase() + r.provider.slice(1);
    return (
      <div className="fulfil-actions">
        <p className="notice small">
          This request has a {name} order, but {name} is turned off. Turn it back on and use “Check {name}” to settle it; don&apos;t buy
          it again by hand or decline it.
        </p>
      </div>
    );
  }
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
        {r.providerStatus === "pending" ? (
          <>
            <ActionForm action={transitionRedemptionAction} submitLabel={`Send to ${vendor.name} again`} variant="secondary" className="inline-form">
              {hidden("ordered")}
            </ActionForm>
            <p className="muted small">
              If {vendor.name} says it has no order for this request: sending it again looks it up first and won&apos;t buy it twice in the same{" "}
              {vendor.name} account. Check that the API key and base URL are the account it was sent to before you do.
            </p>
          </>
        ) : null}
      </div>
    );
  }
  // A Tremendous gift card is delivered by DMing its link; this one's link is saved but hasn't gone out.
  if (awaitsLinkDelivery(r)) {
    return (
      <div className="fulfil-actions">
        <p className="notice small">
          The gift card link is saved but hasn&apos;t reached them yet
          {linkBlocker ? `: ${linkBlocker}` : " (Slack didn't confirm the message)"}. Send it again, or mark it delivered once they have it
          (it&apos;s also on their redemption page).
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
  if (oneStep && (r.status === "approved" || r.status === "ordered" || r.status === "shipped")) {
    return (
      <div className="fulfil-actions">
        <div>
          <ActionForm
            action={redeemRedemptionAction}
            submitLabel={r.status === "approved" ? `${REDEEM_LABEL} (spends ${r.points} pts)` : REDEEM_LABEL}
            className="inline-form"
          >
            <input type="hidden" name="id" value={r.id} />
            <label className="field">
              <span>Reference (optional)</span>
              <input name="providerRef" maxLength={200} placeholder="Receipt or booking number" />
            </label>
          </ActionForm>
          <p className="manual-note">{MANUAL_NOTE}</p>
        </div>
        {r.status === "approved" ? (
          <ActionForm action={transitionRedemptionAction} submitLabel="Decline (return points)" variant="secondary" className="inline-form">
            {hidden("declined")}
            <label className="field">
              <span>Note to them (optional)</span>
              <input name="note" maxLength={1000} placeholder="Why it can't happen" />
            </label>
          </ActionForm>
        ) : (
          <p className="muted small">
            Already ordered, so it can&apos;t be declined.{" "}
            {admin ? "Use a points adjustment if you need to give points back." : "If points need to go back, ask a super admin for a points adjustment."}
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="fulfil-actions">
      {vendor && r.status === "approved" && denom && !(r.tremendousProductId ?? denom.tremendousProductId) ? (
        <p className="notice small">
          The {formatDenomination(denom.valueCents)} amount isn&apos;t linked to a {vendor.name} product yet.{" "}
          {prize && admin ? <Link href={`/admin/prizes/${prize.id}`}>Pick its gift card from the catalog</Link> : "An admin has to pick its gift card from the catalog"} before ordering.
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
        if (to === "declined" && buyer) {
          return (
            <p key={to} className="notice small">
              <strong>{buyer}</strong> claimed it in the Order queue and is buying it, so it can&apos;t be declined until it&apos;s released there.
            </p>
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
        // Not delivered before it's shipped (the queue's "Add the tracking" link above covers it).
        if (to === "delivered" && r.status !== "shipped" && isQueuePrize(prize?.type)) return null;
        if ((to === "ordered" || to === "shipped") && isQueuePrize(prize?.type)) {
          // Claimed, bought and shipped from the Order queue (the store, order number, what we paid, tracking).
          return (
            <div key={to} className="request-order">
              <OrderButton request={r} />
              <p className="muted small">
                {to === "ordered" ? "Claim it there, buy it, then record the store, order number and cost." : "Share the shipment link or tracking number with the recipient."}
              </p>
            </div>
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
            <div key={to}>
              <ActionForm action={transitionRedemptionAction} submitLabel={`Mark ordered (spends ${r.points} pts)`} className="inline-form">
                {hidden(to)}
                <label className="field">
                  <span>Order reference (optional)</span>
                  <input name="providerRef" maxLength={200} placeholder="Receipt or order number" />
                </label>
              </ActionForm>
              {/* A gift card bought by hand (Tremendous off) gets the reminder. */}
              {giftCard ? <p className="manual-note">{MANUAL_NOTE}</p> : null}
            </div>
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
                  <span>Tracking link (optional)</span>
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
        <p className="muted small">
          Already {redeemsInOneStep(prize?.type) ? "redeemed" : "ordered"}, so it can&apos;t be declined. Use a points adjustment if you need to give
          points back.
        </p>
      ) : null}
    </div>
  );
}

/** What's known about one redemption: address, tracking, codes sent, vendor order, note. */
export function RedemptionFacts({ r, prize, timeZone }: { r: Redemption; prize: Prize | undefined; timeZone: string }) {
  const s = r.shipping;
  const tracking = trackingLink(r);
  const approval = r.decidedBy === AUTO_APPROVER ? "Auto-approved when requested" : `Approved by ${r.decidedBy}`;
  return (
    <div className="fulfil-body">
      {answersText(r.answers) ? (
        <p className="small">
          <strong>Their answers:</strong> {answersText(r.answers)}
        </p>
      ) : null}
      {r.decidedBy ? (
        <p className="small muted">
          {r.status === "cancelled"
            ? "Cancelled by the requester"
            : r.status === "declined" && r.approvedAt
              ? `${approval}, then declined`
              : r.status === "declined"
                ? `Declined by ${r.decidedBy}`
                : approval}
        </p>
      ) : null}
      {s ? (
        <div className="small">
          <strong>Ship to</strong>
          <DeliverySummary address={s} />
        </div>
      ) : null}
      {tracking || trackingText(r) ? (
        <p className="small">
          Tracking: {trackingText(r) ? `${trackingText(r)} ` : null}
          {tracking ? (
            <a href={tracking} target="_blank" rel="noopener noreferrer nofollow">
              {trackingLinkLabel(r)} ↗
            </a>
          ) : null}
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
  );
}
