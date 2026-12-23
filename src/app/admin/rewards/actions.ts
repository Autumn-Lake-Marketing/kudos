"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { assertAdmin, assertFulfilment, assertSuperAdmin } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getAdminDeps, getNotificationSlack, getPointsWriter } from "@/lib/data";
import { PointsRuleError, type KudosStore } from "@/lib/data/store";
import type { DirectGift, Redemption, ShippingAddress } from "@/lib/domain/types";
import { parseShipping, parseTrackingUrl, SHIPPING_FIELDS } from "@/lib/points/catalogue";
import { directGiftDm, directGiftStatusDm, dmDirectGift } from "@/lib/slack/direct-gift";
import { centsText, isStockStatus, parseCents, parseMarkup, parseSaleEnd, premiumPoints } from "@/lib/points/premium";
import { notifyRequester, refreshAdminMessages } from "@/lib/redemptions/notify";
import type { ActionResult } from "../actions";

// Admin > Rewards: the Gift shelf (buying details, points, sales, price checks and reviews) and the
// Order queue (order number, what we paid, tracking). Every action starts with assertAdmin(), or
// assertSuperAdmin() for the markup, or assertFulfilment() for the Order queue's three steps
// (admins and rewards managers; sending or cancelling a direct gift stays admins only). The buying details and sales save through the admin's own
// RLS-scoped store (admins-only policies); points, the regular cost, price checks, reviews and
// orders go through the service-role functions, which lock the rows they change.

const text = (formData: FormData, name: string) => formData.get(name)?.toString().trim() ?? "";
const optional = (formData: FormData, name: string, max: number) => text(formData, name).slice(0, max) || null;

function errorMessage(error: unknown): string {
  if (error instanceof PointsRuleError) return `${error.message.replace(/\.$/, "")}.`;
  const message = error instanceof Error ? error.message : String(error);
  if (/prizes_sale_check/.test(message)) return "The sale points must be below the regular points.";
  return message;
}

function revalidateShelf(prizeId?: string) {
  for (const path of ["/admin/rewards/gift-shelf", "/admin/rewards/orders", "/admin/rewards/reports", "/admin/prizes", "/prizes", "/rewards", "/"]) revalidatePath(path);
  if (prizeId) revalidatePath(`/admin/rewards/gift-shelf/${prizeId}`);
}

/** A buying link: https only (it's shown as a link to admins). */
function parseBuyUrl(value: string): { ok: true; url: string | null } | { ok: false; message: string } {
  if (!value) return { ok: true, url: null };
  const parsed = parseTrackingUrl(value);
  if (parsed.ok && (parsed.url?.length ?? 0) > 1000) return { ok: false, message: "Keep the buy link under 1,000 characters." };
  return parsed.ok ? parsed : { ok: false, message: "The buy link must start with https://." };
}

// ---------------------------------------------------------------------------
// Gift shelf
// ---------------------------------------------------------------------------

/** The buying details: link, store, what to buy, regular cost, the old platform's price, notes. */
export async function saveSourcingAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const prizeId = text(formData, "prizeId");
  const buy = parseBuyUrl(text(formData, "buyUrl"));
  if (!buy.ok) return buy;
  const regularText = text(formData, "regularCost");
  const regular = regularText ? parseCents(regularText) : null;
  if (regularText && regular === null) return { ok: false, message: "The regular cost is a dollar amount like 35 or 129.95." };
  const coinsText = text(formData, "compareCoins").replace(/,/g, "");
  const coins = coinsText ? (/^\d{1,9}$/.test(coinsText) && Number(coinsText) > 0 && Number(coinsText) <= 100_000_000 ? Number(coinsText) : null) : null;
  if (coinsText && coins === null) return { ok: false, message: "The old platform price is a whole number of coins, like 2750." };
  try {
    const { store } = await getAdminDeps();
    const prize = await store.getPrize(prizeId);
    if (!prize || prize.type !== "premium_gift") return { ok: false, message: "That gift doesn't exist anymore." };
    // The details through the admin's own store; the regular cost (which a price review also
    // writes) in one locked step that supersedes a waiting review only when it really changes.
    await store.savePrizeSourcing({
      prizeId,
      buyUrl: buy.url,
      supplier: optional(formData, "supplier", 120),
      buyNote: optional(formData, "buyNote", 500),
      tier: optional(formData, "tier", 40),
      compareCoins: coins,
      notes: optional(formData, "notes", 2000),
      actor: admin.email,
    });
    // Only when the admin changed the box (a form opened before a price check mustn't put an old cost back).
    const was = text(formData, "regularCostWas");
    if (was !== (regular === null ? "" : String(regular))) await (await getPointsWriter()).setRegularCost({ prizeId, cents: regular, actor: admin.email });
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidateShelf(prizeId);
  return { ok: true, message: "Buying details saved." };
}

/**
 * The gift's points: the suggestion from the rule, or an admin's own number with a reason (kept on
 * its buying details). Members' points only change here or when a price review is accepted.
 */
export async function saveGiftPointsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const prizeId = text(formData, "prizeId");
  const raw = text(formData, "points").replace(/,/g, "");
  if (!/^\d{1,7}$/.test(raw) || Number(raw) < 1 || Number(raw) > 1_000_000) return { ok: false, message: "Points are a whole number from 1 to 1,000,000." };
  const points = Number(raw);
  const reason = text(formData, "reason").slice(0, 500);
  try {
    const { store } = await getAdminDeps();
    const [prize, sourcing, settings] = await Promise.all([store.getPrize(prizeId), store.getPrizeSourcing(prizeId), store.getSettings()]);
    if (!prize || prize.type !== "premium_gift") return { ok: false, message: "That gift doesn't exist anymore." };
    const suggested = premiumPoints(sourcing?.regularCostCents ?? null, settings.premiumMarkup, settings.dollarsPerPoint);
    const override = suggested === null || points !== suggested;
    if (override && reason.length < 3) return { ok: false, message: `These aren't the suggested points${suggested ? ` (${suggested.toLocaleString("en-US")})` : ""}, so say why (a few words).` };
    // One locked step (kudos_set_gift_points()): the points, an ended sale cleared (a running one
    // must stay below them), a waiting price review superseded, and the reason.
    await (await getPointsWriter()).setGiftPoints({ prizeId, points, reason: override ? reason : null, actor: admin.email });
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidateShelf(prizeId);
  return { ok: true, message: `Saved: ${points.toLocaleString("en-US")} points.` };
}

/** Starts, changes or ends a sale (empty points = no sale; empty end = until an admin ends it). */
export async function saveSaleAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const prizeId = text(formData, "prizeId");
  const raw = text(formData, "salePoints").replace(/,/g, "");
  const end = parseSaleEnd(text(formData, "saleEndsAt"), appTimezone());
  if (!end.ok) return { ok: false, message: "Pick when the sale ends, or leave it empty." };
  let salePoints: number | null = null;
  if (raw) {
    if (!/^\d{1,7}$/.test(raw) || Number(raw) < 1) return { ok: false, message: "Sale points are a whole number, 1 or more." };
    salePoints = Number(raw);
  }
  if (salePoints !== null && end.at && end.at.getTime() <= Date.now()) return { ok: false, message: "That end time has already passed." };
  try {
    const { store } = await getAdminDeps();
    const prize = await store.getPrize(prizeId);
    if (!prize || prize.type !== "premium_gift") return { ok: false, message: "That gift doesn't exist anymore." };
    if (salePoints !== null && salePoints >= (prize.pointCost ?? 0)) return { ok: false, message: `Sale points must be below the regular ${(prize.pointCost ?? 0).toLocaleString("en-US")} points.` };
    await store.setPrizeSale(prizeId, { salePointCost: salePoints, saleEndsAt: salePoints === null ? null : end.at });
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidateShelf(prizeId);
  return { ok: true, message: salePoints === null ? "Sale ended." : `On sale for ${salePoints.toLocaleString("en-US")} points.` };
}

/** An admin's price check: the price seen, whether it's a sale, the stock, the source. */
export async function recordPriceCheckAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const prizeId = text(formData, "prizeId");
  const stock = text(formData, "stockStatus");
  if (!isStockStatus(stock)) return { ok: false, message: "Pick a stock status." };
  const seenText = text(formData, "observed");
  const seen = seenText ? parseCents(seenText) : null;
  if (seenText && seen === null) return { ok: false, message: "The price is a dollar amount like 35 or 129.95." };
  if (seen === null && stock === "in_stock") return { ok: false, message: "Enter the price you saw." };
  const regularText = text(formData, "regular");
  const regular = regularText ? parseCents(regularText) : null;
  if (regularText && regular === null) return { ok: false, message: "The regular price is a dollar amount like 35 or 129.95." };
  let result;
  try {
    const writer = await getPointsWriter();
    result = await writer.recordPriceCheck({
      prizeId,
      observedCents: seen,
      regularCents: regular,
      stockStatus: stock,
      onSale: formData.get("onSale") === "on",
      source: optional(formData, "source", 1000),
      checkedBy: "admin",
      actor: admin.email,
      note: optional(formData, "note", 500),
    });
  } catch (error) {
    return { ok: false, message: `Couldn't record it: ${errorMessage(error)}` };
  }
  revalidateShelf(prizeId);
  const parts = ["Price check saved."];
  if (result.hidden) parts.push("It's hidden from the shop until it's back in stock.");
  if (result.review) parts.push(`The regular price changed, so a review is waiting: ${result.review.oldPoints?.toLocaleString("en-US") ?? "—"} → ${result.review.newPoints.toLocaleString("en-US")} points.`);
  return { ok: true, message: parts.join(" ") };
}

/** Accept (the new points) or dismiss a waiting price review. */
export async function decidePriceReviewAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const decision = text(formData, "decision");
  if (decision !== "accept" && decision !== "dismiss") return { ok: false, message: "Accept or dismiss." };
  let done;
  try {
    done = await (await getPointsWriter()).decidePriceReview({ reviewId: text(formData, "reviewId"), accept: decision === "accept", actor: admin.email });
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
  revalidateShelf(done.review.prizeId);
  if (!done.decided) return { ok: true, message: `Already ${done.review.status}${done.review.decidedBy ? ` by ${done.review.decidedBy}` : ""}. Nothing changed.` };
  return { ok: true, message: decision === "accept" ? `Accepted: it's ${done.review.newPoints.toLocaleString("en-US")} points now.` : "Dismissed. The points stay as they are." };
}

/** An admin has seen that a gift's shipping changed: the flag goes (nothing else changes). */
export async function ackShippingChangeAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const prizeId = text(formData, "prizeId");
  const seen = text(formData, "seenCents");
  if (!prizeId || !/^\d{1,9}$/.test(seen)) return { ok: false, message: "Reload the page and try again." };
  let cleared;
  try {
    cleared = await (await getPointsWriter()).ackShippingChange({ prizeId, seenCents: Number(seen), actor: admin.email });
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
  revalidateShelf(prizeId);
  return { ok: true, message: cleared ? "Got it." : "It was cleared already, or shipping changed again. Reload the page to see it." };
}

/** The premium gift markup and the review threshold (super admins and owners only; the database checks too). */
export async function saveMarkupAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertSuperAdmin();
  const markup = parseMarkup(text(formData, "markup"));
  if (markup === null) return { ok: false, message: "The markup is a number from 1 to 3, like 1.07." };
  const pctText = text(formData, "threshold");
  if (!/^\d{1,3}$/.test(pctText) || Number(pctText) < 1 || Number(pctText) > 100) return { ok: false, message: "The review threshold is a whole percent from 1 to 100." };
  try {
    const { store } = await getAdminDeps();
    await store.updateSettings({ premiumMarkup: markup, priceReviewThresholdPct: Number(pctText) });
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidateShelf();
  return { ok: true, message: "Saved. Suggested points use the new markup; no gift's points changed." };
}

// ---------------------------------------------------------------------------
// Order queue
// ---------------------------------------------------------------------------

/** After an order step: the member's DM and the admins' Slack messages, after the response. */
function followUp(writer: KudosStore, r: Redemption, dm: boolean) {
  const slack = getNotificationSlack();
  if (!slack) return;
  after(async () => {
    try {
      if (dm) await notifyRequester({ store: writer, slack }, r);
      await refreshAdminMessages({ store: writer, slack }, r.id);
    } catch (error) {
      console.error("order follow-up failed", r.id, error instanceof Error ? error.name : typeof error);
    }
  });
}

function revalidateOrder(id: string) {
  revalidateShelf();
  for (const path of ["/admin/redemptions", `/admin/redemptions/${id}`, `/redemptions/${id}`, "/redemptions", "/rewards/history"]) revalidatePath(path);
}

/** A direct gift's DM to its recipient, after the response (no points, so nothing else to refresh). */
function followUpGift(writer: KudosStore, gift: DirectGift, message: { text: string; blocks: unknown[] } | null) {
  const slack = getNotificationSlack();
  if (!slack || !message) return;
  after(async () => {
    try {
      await dmDirectGift(slack, await writer.getPerson(gift.personId), message as Parameters<typeof dmDirectGift>[2]);
    } catch (error) {
      console.error("direct gift DM failed", gift.id, error instanceof Error ? error.name : typeof error);
    }
  });
}

const isDirect = (formData: FormData) => text(formData, "kind") === "direct";

/** A second "Mark ordered" (another admin, an old page): the first order stays. */
function alreadyOrderedText(order: { orderNumber: string; actualPaidCents: number; orderedBy: string }): string {
  return `Already ordered by ${order.orderedBy} (order ${order.orderNumber}, paid ${centsText(order.actualPaidCents)}). Nothing changed.`;
}

/** Placed the order: the order number and what we paid. An approved request becomes ordered (its points are spent). */
export async function recordOrderAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  // Admins and rewards managers (the Order queue): requests and direct gifts alike.
  const admin = await assertFulfilment();
  const id = text(formData, "id");
  const orderNumber = text(formData, "orderNumber");
  if (!orderNumber || orderNumber.length > 120) return { ok: false, message: "Enter the order number (up to 120 characters)." };
  const paid = parseCents(text(formData, "actualPaid"), { allowZero: true });
  if (paid === null) return { ok: false, message: "Enter what you paid, like 37.45 (tax and shipping in)." };
  if (isDirect(formData)) {
    try {
      const writer = await getPointsWriter();
      const done = await writer.recordDirectGiftOrder({ giftId: id, orderNumber, actualPaidCents: paid, actor: admin.email });
      if (done.ordered) followUpGift(writer, done.gift, directGiftStatusDm(done.gift));
      revalidateGifts();
      return { ok: true, message: done.ordered ? "Ordered. They'll get a Slack DM. No points were spent (it's a direct gift)." : done.recorded ? "Order details saved." : alreadyOrderedText(done.order) };
    } catch (error) {
      return { ok: false, message: errorMessage(error) };
    }
  }
  let done;
  try {
    const writer = await getPointsWriter();
    done = await writer.recordGiftOrder({ redemptionId: id, orderNumber, actualPaidCents: paid, actor: admin.email });
    followUp(writer, done.redemption, done.ordered);
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
  revalidateOrder(id);
  if (!done.recorded) return { ok: true, message: alreadyOrderedText(done.order) };
  return {
    ok: true,
    message: done.ordered ? `Ordered. ${done.redemption.points.toLocaleString("en-US")} points are now spent; they'll get a Slack DM.` : "Order details saved.",
  };
}

/** Shipped: a tracking link and/or a number with its carrier. The member gets a DM with them. */
export async function shipOrderAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  // Admins and rewards managers (the Order queue): requests and direct gifts alike.
  const admin = await assertFulfilment();
  const id = text(formData, "id");
  const tracking = parseTrackingUrl(text(formData, "trackingUrl"));
  if (!tracking.ok) return tracking;
  const number = optional(formData, "trackingNumber", 120);
  const carrier = optional(formData, "trackingCarrier", 60);
  if (!tracking.url && !number) return { ok: false, message: "Add a tracking link or a tracking number." };
  if (isDirect(formData)) {
    try {
      const writer = await getPointsWriter();
      const done = await writer.shipDirectGift({ giftId: id, trackingUrl: tracking.url, trackingNumber: number, trackingCarrier: carrier, actor: admin.email });
      if (done.shipped) followUpGift(writer, done.gift, directGiftStatusDm(done.gift));
      revalidateGifts();
      return { ok: true, message: done.shipped ? "Marked shipped. They'll get a Slack DM with the tracking." : "Tracking updated." };
    } catch (error) {
      return { ok: false, message: errorMessage(error) };
    }
  }
  let done;
  try {
    const writer = await getPointsWriter();
    done = await writer.shipGift({ redemptionId: id, trackingUrl: tracking.url, trackingNumber: number, trackingCarrier: carrier, actor: admin.email });
    followUp(writer, done.redemption, done.shipped);
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
  revalidateOrder(id);
  return { ok: true, message: done.shipped ? "Marked shipped. They'll get a Slack DM with the tracking." : "Tracking updated." };
}

/** Arrived. */
export async function deliveredOrderAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  // Admins and rewards managers (the Order queue): requests and direct gifts alike.
  const admin = await assertFulfilment();
  const id = text(formData, "id");
  if (isDirect(formData)) {
    try {
      const writer = await getPointsWriter();
      const done = await writer.finishDirectGift({ giftId: id, to: "delivered", actor: admin.email });
      if (done.changed) followUpGift(writer, done.gift, directGiftStatusDm(done.gift));
      revalidateGifts();
      return { ok: true, message: done.changed ? "Marked delivered." : "Already delivered. Nothing changed." };
    } catch (error) {
      return { ok: false, message: errorMessage(error) };
    }
  }
  let r: Redemption;
  try {
    const writer = await getPointsWriter();
    // Delivered only after it shipped (tracking saved, the member told), as on the request's page.
    const current = await writer.getRedemption(id);
    if (current?.status === "delivered") return { ok: true, message: "Already delivered. Nothing changed." };
    if (current && current.status !== "shipped" && (await writer.getPrize(current.prizeId))?.type === "premium_gift") {
      return { ok: false, message: "Mark it shipped (with the tracking) first." };
    }
    r = await writer.transitionRedemption({ redemptionId: id, to: "delivered", actor: admin.email });
    followUp(writer, r, true);
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
  revalidateOrder(id);
  return { ok: true, message: "Marked delivered." };
}

// ---------------------------------------------------------------------------
// Direct gifts (no points)
// ---------------------------------------------------------------------------

function revalidateGifts() {
  revalidateShelf();
  revalidatePath("/admin/rewards/direct-gifts");
}

const REQUEST_KEY = /^[A-Za-z0-9-]{16,64}$/;

/**
 * Send a premium gift to a teammate with no points spent. The admin enters the
 * address, or the recipient gets a Slack DM with "Confirm shipping address" and the gift waits in
 * the Order queue until they do. The form's one-time key makes a double click one gift.
 */
export async function sendDirectGiftAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const requestKey = text(formData, "requestKey");
  if (!REQUEST_KEY.test(requestKey)) return { ok: false, message: "This form is out of date. Reload the page and try again." };
  const personId = text(formData, "personId");
  const prizeId = text(formData, "prizeId");
  if (!personId) return { ok: false, message: "Pick who it's for." };
  if (!prizeId) return { ok: false, message: "Pick the gift." };
  let shipping: ShippingAddress | null = null;
  if (text(formData, "addressMode") === "enter") {
    const parsed = parseShipping(Object.fromEntries(SHIPPING_FIELDS.map((f) => [f.key, text(formData, f.key)])));
    if (!parsed.ok) return { ok: false, message: parsed.message };
    shipping = parsed.address;
  }
  let done;
  try {
    const writer = await getPointsWriter();
    // "Ask them in Slack" needs a DM that can reach them; otherwise the gift would wait for ever.
    if (!shipping) {
      const recipient = await writer.getPerson(personId);
      if (!recipient?.slackUserId || !getNotificationSlack()) {
        return { ok: false, message: "We can't DM them in Slack (no Slack account linked, or Slack isn't connected). Enter their address instead." };
      }
    }
    const me = await writer.getPersonByEmail(admin.email);
    done = await writer.createDirectGift({ personId, prizeId, shipping, note: optional(formData, "note", 500), actor: admin.email, actorPersonId: me?.id ?? null, requestKey });
    if (done.created) followUpGift(writer, done.gift, directGiftDm(done.gift, me));
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
  revalidateGifts();
  if (!done.created) return { ok: true, message: "Already sent: this form went through before, so nothing changed." };
  return {
    ok: true,
    message:
      done.gift.status === "awaiting_address"
        ? "Sent. They'll get a Slack DM to confirm their shipping address; it waits in the Order queue until they do."
        : "Sent. It's in the Order queue, ready to order. They'll get a Slack DM.",
  };
}

/** Cancel a direct gift before it's ordered. */
export async function cancelDirectGiftAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  try {
    const done = await (await getPointsWriter()).finishDirectGift({ giftId: text(formData, "id"), to: "cancelled", actor: admin.email });
    revalidateGifts();
    return { ok: true, message: done.changed ? "Cancelled." : "It was already cancelled." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}
