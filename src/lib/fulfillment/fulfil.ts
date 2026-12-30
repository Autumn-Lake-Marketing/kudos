/**
 * One admin step in the fulfillment queue: ask the redemption's provider (manual by default),
 * then record the result through the transactional transition_redemption function. If the
 * provider refuses, nothing is recorded: no spend, no status change.
 *
 * Gift cards with Tremendous turned on go through the vendor instead of the admin's paste:
 *
 *   approved --(order placed and completed)--> ordered (one spend) --> shipped (link saved + DM)
 *   approved --(waiting at Tremendous / not confirmed)--> stays approved, hold kept, "pending"
 *   approved --(refused or failed)--> stays approved, hold kept, "failed" with the reason
 *
 * A pending order is finished with checkVendorOrder() (a read, never a purchase). Retrying a
 * failed one is safe: the vendor order is keyed by the redemption id, so it's never bought twice.
 */
import { PointsRuleError, type KudosStore, type RedemptionTransitionInput } from "@/lib/data/store";
import type { Redemption } from "@/lib/domain/types";
import { planTransition } from "@/lib/points/redemptions";
import {
  ProviderConfigError,
  ProviderDisabledError,
  ProviderOrderError,
  ProviderOrderFinalError,
  ProviderOrderNotFoundError,
  type Env,
  type FulfillmentOrder,
  type FulfillmentProvider,
  type PlacedOrder,
} from "./provider";
import { providerEnv, providerForRedemption } from "./registry";

export type FulfilInput = Omit<RedemptionTransitionInput, "note" | "trackingUrl" | "giftCardCode" | "providerRef"> & {
  note: string | null;
  trackingUrl: string | null;
  giftCardCode: string | null;
  providerRef: string | null;
};

type VendorProvider = FulfillmentProvider & { id: Exclude<FulfillmentProvider["id"], "manual"> };

const vendorName = (provider: VendorProvider) => provider.id.charAt(0).toUpperCase() + provider.id.slice(1);

async function loadOrder(store: KudosStore, redemptionId: string): Promise<FulfillmentOrder> {
  const redemption = await store.getRedemption(redemptionId);
  if (!redemption) throw new PointsRuleError("Redemption not found");
  const [prize, person] = await Promise.all([
    store.getPrize(redemption.prizeId),
    store.getPerson(redemption.personId),
  ]);
  if (!prize || !person) throw new PointsRuleError("That redemption's prize or person is missing");
  return { redemption, prize, person };
}

/** A message that's safe to show an admin (vendor errors already are; anything else is generic). */
function safeMessage(error: unknown, provider: VendorProvider): string {
  if (error instanceof ProviderOrderError || error instanceof ProviderConfigError || error instanceof ProviderDisabledError || error instanceof PointsRuleError) {
    return error.message;
  }
  return `Something unexpected went wrong while ordering from ${vendorName(provider)}. Check the request in ${vendorName(provider)} before trying again.`;
}

/**
 * Saves a failed vendor call on the redemption and returns the error to throw. An uncertain
 * failure (the order may exist anyway) stays "pending", so nobody can decline or re-order it by
 * hand until it's been checked; a definite one is "failed", which allows a retry or a decline.
 * Checking (or sending again) an order that's already pending at the vendor is stricter: only the
 * vendor's final word (a lookup saying failed or canceled) makes it "failed". A refused key (401/403), a rate limit
 * (429), any other lookup error or missing settings keep it pending, because the gift card may
 * still go out and a decline would hand the points back too.
 * Once the vendor has completed the order ("placed", or already marked ordered) it stays placed:
 * a hiccup fetching the link doesn't undo the purchase.
 */
async function recordFailure(store: KudosStore, provider: VendorProvider, r: Redemption, error: unknown, options: { lookup?: boolean } = {}): Promise<Error> {
  // Nothing learned (e.g. it was only just sent): keep the saved attempt and its time as they are.
  if (error instanceof ProviderOrderError && error.nothingNew) return new PointsRuleError(error.message);
  const known = error instanceof ProviderOrderError || error instanceof ProviderConfigError;
  const pendingAtVendor = r.provider === provider.id && r.providerStatus === "pending";
  const uncertain =
    !known ||
    (error instanceof ProviderOrderError && error.uncertain) ||
    (options.lookup === true && pendingAtVendor && !(error instanceof ProviderOrderFinalError));
  const status = r.status === "ordered" || r.providerStatus === "placed" ? "placed" : uncertain ? "pending" : "failed";
  const base = safeMessage(error, provider);
  const message = uncertain && status === "pending" ? `Not confirmed yet: ${base} Use “Check ${vendorName(provider)}” to see where it stands.` : base;
  try {
    await store.recordProviderAttempt({
      redemptionId: r.id,
      provider: provider.id,
      status,
      providerRef: error instanceof ProviderOrderError ? error.providerRef : null,
      message,
    });
  } catch (recordError) {
    // The vendor's answer still matters more than the bookkeeping; never log vendor bodies.
    console.error("couldn't record the fulfillment attempt", r.id, recordError instanceof Error ? recordError.name : typeof recordError);
  }
  return new PointsRuleError(message);
}

/**
 * The vendor answered with an order: still waiting (record it, keep the hold), or done (mark it
 * ordered, which spends the points once, then save the link as the code: "shipped").
 */
async function settle(store: KudosStore, provider: VendorProvider, order: FulfillmentOrder, placed: PlacedOrder, actor: string): Promise<Redemption> {
  const id = order.redemption.id;
  if (placed.pending) {
    return store.recordProviderAttempt({
      redemptionId: id,
      provider: provider.id,
      status: "pending",
      providerRef: placed.providerRef,
      message: `Waiting in ${vendorName(provider)}: ${placed.vendorStatus ?? "not complete yet"}. Nothing is spent until it's done.`,
    });
  }
  const step = (to: "ordered" | "shipped", extra: Partial<RedemptionTransitionInput> = {}) =>
    store.transitionRedemption({ redemptionId: id, to, actor, note: null, trackingUrl: null, giftCardCode: null, providerRef: placed.providerRef, ...extra });
  try {
    // Done at the vendor. Saying so first means it can't be declined or bought again by hand.
    await store.recordProviderAttempt({ redemptionId: id, provider: provider.id, status: "placed", providerRef: placed.providerRef, message: placed.note ?? null });
    let r = (await store.getRedemption(id))!;
    // Another click may already have finished it; the database refuses any second spend anyway.
    if (r.status === "approved") r = await step("ordered");
    if (r.status === "ordered" && placed.giftCardCode) r = await step("shipped", { giftCardCode: placed.giftCardCode });
    return r;
  } catch (error) {
    const reason = error instanceof Error ? error.message.replace(/\.$/, "") : "unknown error";
    throw new PointsRuleError(
      `${vendorName(provider)} completed order ${placed.providerRef ?? ""}, but Kudos couldn't save it (${reason}). Nothing will be bought twice: use “Check ${vendorName(provider)}” to finish`,
    );
  }
}

async function orderWithVendor(store: KudosStore, provider: VendorProvider, order: FulfillmentOrder, input: FulfilInput): Promise<Redemption> {
  const r = order.redemption;
  const plan = planTransition(r.status, "ordered");
  if (!plan.ok) throw new PointsRuleError(plan.message);
  // Already sent: look it up instead of ordering again.
  if (r.provider === provider.id && r.providerStatus === "placed") return checkWithVendor(store, provider, order, input.actor);
  const resend = r.provider === provider.id && r.providerStatus === "pending";
  if (resend) {
    if (!provider.checkOrder) throw new PointsRuleError(`${vendorName(provider)} orders can't be checked from Kudos`);
    let found: PlacedOrder | null = null;
    try {
      found = await provider.checkOrder(order);
    } catch (error) {
      // Only "no such order here" (past the in-flight window) goes on to send it again below.
      if (!(error instanceof ProviderOrderNotFoundError)) throw await recordFailure(store, provider, r, error, { lookup: true });
    }
    if (found) return settle(store, provider, order, found, input.actor);
  }
  // A vendor order that ended failed or canceled answers every repeat itself (same external_id).
  if (r.provider === provider.id && r.providerStatus === "failed" && r.providerRef) {
    throw new PointsRuleError(
      `${vendorName(provider)} order ${r.providerRef} ended without delivering, and ${vendorName(provider)} won't take a second order for the same request. Decline it (the points go back) so they can request it again, or turn ${vendorName(provider)} off and buy it by hand`,
    );
  }
  // Claim it as in flight before calling the vendor (compare-and-set on the status read above),
  // so it can't be declined meanwhile and a second click at the same moment doesn't send it too.
  // A pending one the vendor doesn't have is already claimed; sending it again reuses its key.
  if (resend) {
    await store.recordProviderAttempt({ redemptionId: r.id, provider: provider.id, status: "pending", providerRef: null, message: `Sending the order to ${vendorName(provider)} again.` });
  } else {
    await store.claimProviderAttempt({ redemptionId: r.id, provider: provider.id, expectedStatus: r.providerStatus, message: `Sending the order to ${vendorName(provider)}.` });
  }
  let placed: PlacedOrder;
  try {
    placed = await provider.placeOrder(order, { providerRef: null });
  } catch (error) {
    // Sending again after an uncertain first send: even a definite refusal of this POST says
    // nothing about the first one, so it stays pending (no decline, no refund).
    throw await recordFailure(store, provider, r, error, { lookup: resend });
  }
  return settle(store, provider, order, placed, input.actor);
}

async function checkWithVendor(store: KudosStore, provider: VendorProvider, order: FulfillmentOrder, actor: string): Promise<Redemption> {
  if (!provider.checkOrder) throw new PointsRuleError(`${vendorName(provider)} orders can't be checked from Kudos`);
  let placed: PlacedOrder;
  try {
    placed = await provider.checkOrder(order);
  } catch (error) {
    throw await recordFailure(store, provider, order.redemption, error, { lookup: true });
  }
  return settle(store, provider, order, placed, actor);
}

/**
 * An approved redemption whose vendor order was completed ("placed": bought, but marking it
 * ordered didn't finish) belongs to that vendor until it's settled: with the vendor turned off
 * it isn't handed to the manual path, which would invite a second purchase. (A pending one is
 * already refused by the database's vendor guard.) Null when nothing is held.
 */
export function heldVendorOrder(r: Pick<Redemption, "status" | "provider" | "providerStatus" | "providerRef">): { vendor: string; ref: string | null } | null {
  if (r.status !== "approved" || r.provider === "manual" || r.providerStatus !== "placed") return null;
  return { vendor: r.provider.charAt(0).toUpperCase() + r.provider.slice(1), ref: r.providerRef };
}

export async function fulfil(store: KudosStore, input: FulfilInput, env: Env = providerEnv()): Promise<Redemption> {
  const order = await loadOrder(store, input.redemptionId);
  const { redemption, prize } = order;
  const provider = providerForRedemption(prize, redemption, env);
  let { trackingUrl, giftCardCode, providerRef, note } = input;

  const held = heldVendorOrder(redemption);
  if (held && provider.id !== redemption.provider && input.to !== "declined") {
    throw new PointsRuleError(
      `This request already has a ${held.vendor} order${held.ref ? ` (${held.ref})` : ""}. Turn ${held.vendor} back on and use “Check ${held.vendor}” to settle it, instead of buying it again by hand`,
    );
  }
  // A vendor's order reference is never replaced: a hand reference goes in the note instead.
  if (!provider.automatic && redemption.provider !== "manual" && redemption.providerRef && providerRef?.trim() && providerRef.trim() !== redemption.providerRef) {
    note = [note?.trim(), `Bought by hand: ${providerRef.trim()}`].filter(Boolean).join(" · ");
    providerRef = null;
  }

  if (input.to === "ordered") {
    if (provider.automatic && provider.id !== "manual") return orderWithVendor(store, provider as VendorProvider, order, input);
    providerRef = (await provider.placeOrder(order, { providerRef })).providerRef;
  } else if (input.to === "shipped") {
    if (prize.type === "gift_card") {
      if (provider.automatic && provider.id !== "manual") {
        try {
          giftCardCode = (await provider.issueGiftCardCode(order, { code: null })).code;
        } catch (error) {
          throw await recordFailure(store, provider as VendorProvider, redemption, error);
        }
      } else {
        giftCardCode = (await provider.issueGiftCardCode(order, { code: giftCardCode })).code;
      }
    } else trackingUrl = (await provider.markShipped(order, { trackingUrl })).trackingUrl;
  } else if (input.to === "delivered") {
    // A gift card is delivered by sending its code, which happens at "shipped".
    if (prize.type === "gift_card" && !redemption.shippedAt) {
      throw new PointsRuleError("Send the gift card code first (Send the code), then mark it delivered");
    }
    giftCardCode = null;
    await provider.markDelivered(order);
  }

  return store.transitionRedemption({ ...input, note, trackingUrl, giftCardCode, providerRef });
}

/**
 * Re-reads a vendor order that was pending or interrupted and finishes it if it's done. Never
 * buys anything. Only for approved redemptions whose prize goes through a vendor.
 */
export async function checkVendorOrder(store: KudosStore, input: { redemptionId: string; actor: string }, env: Env = providerEnv()): Promise<Redemption> {
  const order = await loadOrder(store, input.redemptionId);
  if (order.redemption.status !== "approved") throw new PointsRuleError(`Only approved requests have an order to check (this one is ${order.redemption.status})`);
  const provider = providerForRedemption(order.prize, order.redemption, env);
  if (!provider.automatic || provider.id === "manual") {
    const recorded = order.redemption.provider;
    throw new PointsRuleError(
      recorded === "manual"
        ? "This request is fulfilled by hand, so there's no vendor order to check"
        : `${recorded.charAt(0).toUpperCase()}${recorded.slice(1)} is turned off, so its order can't be checked from Kudos. Turn it back on, or check it in their dashboard`,
    );
  }
  return checkWithVendor(store, provider as VendorProvider, order, input.actor);
}
