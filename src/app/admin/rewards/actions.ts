"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { assertAdmin, assertFulfilment, assertSuperAdmin } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { formatDateTime } from "@/lib/format";
import { isQueuePrize } from "@/lib/premium/queue";
import { getAdminDeps, getNotificationSlack, getPointsWriter } from "@/lib/data";
import { PointsRuleError, type KudosStore } from "@/lib/data/store";
import type { ConfirmedDelivery, DirectGift, OrderDmStage, OrderKind, Redemption } from "@/lib/domain/types";
import type { DeliveryResult, ReviewResult } from "@/components/address/DeliveryForm";
import type { DeliveryInput } from "@/lib/address/delivery";
import { reviewAs, submittedDelivery } from "@/lib/address/mine";
import { adminReviewer } from "@/lib/address/review";
import { isAdminAccess } from "@/lib/auth/authorize";
import { isAmazonUrl } from "@/lib/premium/amazon";
import { overPriceText } from "@/lib/premium/price-value";
import { newStatusToken, orderStatusUrl } from "@/lib/premium/status-link";
import { parseTracking, parseTrackingUrl } from "@/lib/premium/tracking";
import { directGiftDm, dmDirectGift } from "@/lib/slack/direct-gift";
import { centsText, isStockStatus, parseCents, parseMarkup, parseSaleEnd, premiumPoints } from "@/lib/points/premium";
import { parseProductTypeChoice } from "@/lib/points/product-types";
import { needsAnswer } from "@/lib/points/amounts";
import { STORE_PATHS } from "@/lib/shop/storefront";
import { refreshAdminMessages } from "@/lib/redemptions/notify";
import { orderDmText, sendOrderDm } from "@/lib/redemptions/order-dm";
import type { ActionResult } from "../actions";

// Admin > Rewards: the Gift shelf (buying details, points, sales, price checks and reviews) and the
// Order queue (who is buying it, the store, order number and what we paid, tracking, the status link).
// Every action starts with assertAdmin(), or assertSuperAdmin() for the markup, or assertFulfilment()
// for the Order queue's steps (admins and rewards managers; releasing someone else's claim and
// sending or cancelling a direct gift stay admins only). The buying details and sales save through the admin's own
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
  if (parsed.ok && parsed.url && (new URL(parsed.url).username || new URL(parsed.url).password)) return { ok: false, message: "The buy link has a sign-in in it. Use the plain link." };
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
  // The backup store: https like the main link, and never Amazon (the database refuses it too).
  const backup = parseBuyUrl(text(formData, "backupBuyUrl"));
  if (!backup.ok) return { ok: false, message: backup.message.replace("buy link", "backup link") };
  if (isAmazonUrl(backup.url)) return { ok: false, message: "The backup link has to be another store, not Amazon (or an Amazon short link)." };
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
      backupBuyUrl: backup.url,
      backupSupplier: backup.url ? optional(formData, "backupSupplier", 120) : null,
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

/** The gift's product type (the store's type filter): one on the list, or none. */
export async function saveProductTypeAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const prizeId = text(formData, "prizeId");
  const picked = parseProductTypeChoice(text(formData, "productType"));
  if (!picked.ok) return picked;
  try {
    const { store } = await getAdminDeps();
    const prize = await store.getPrize(prizeId);
    if (!prize || prize.type !== "premium_gift") return { ok: false, message: "That gift doesn't exist anymore." };
    await store.setProductType(prizeId, picked.productType);
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidateShelf(prizeId);
  for (const path of [...STORE_PATHS, `/admin/prizes/${prizeId}`, `/rewards/${prizeId}`]) revalidatePath(path);
  return { ok: true, message: "Product type saved." };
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

/** The admins' Slack messages about a request, redrawn after the response. */
function refreshMessages(writer: KudosStore, redemptionId: string) {
  const slack = getNotificationSlack();
  if (!slack) return;
  after(async () => {
    try {
      await refreshAdminMessages({ store: writer, slack }, redemptionId);
    } catch (error) {
      console.error("order follow-up failed", redemptionId, error instanceof Error ? error.name : typeof error);
    }
  });
}

function revalidateOrder(id: string) {
  revalidateShelf();
  for (const path of ["/admin/redemptions", `/admin/redemptions/${id}`, `/redemptions/${id}`, "/redemptions", "/rewards/history"]) revalidatePath(path);
}

/** "Someone is sending you a gift", after the response. Its later DMs go through sendOrderDm(). */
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

const kindOf = (formData: FormData): OrderKind => (text(formData, "kind") === "direct" ? "direct" : "request");

/** The order's pages, and for a request the admins' Slack messages about it. */
function afterOrderStep(writer: KudosStore, kind: OrderKind, id: string) {
  if (kind === "direct") {
    revalidateGifts();
    revalidatePath("/redemptions");
    revalidatePath("/rewards/history");
    return;
  }
  refreshMessages(writer, id);
  revalidateOrder(id);
}

/** A second "Record the purchase" (another tab, an old page): the first one stays. */
function alreadyOrderedText(order: { orderNumber: string; actualPaidCents: number; orderedBy: string }): string {
  return `Already ordered by ${order.orderedBy} (order ${order.orderNumber}, paid ${centsText(order.actualPaidCents)}). Nothing changed.`;
}

/** "I'll buy it": one person at a time. Of two clicks at once, the second is told who has it. */
export async function claimOrderAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  // Admins and rewards managers (the Order queue): requests and direct gifts alike.
  const user = await assertFulfilment();
  const kind = kindOf(formData);
  const id = text(formData, "id");
  try {
    const writer = await getPointsWriter();
    const me = await writer.getPersonByEmail(user.email);
    const { claimed, claim } = await writer.claimOrder({ kind, id, actor: user.email, actorPersonId: me?.id ?? null });
    revalidatePath("/admin/rewards/orders");
    if (kind === "request") revalidatePath(`/admin/redemptions/${id}`);
    if (claimed) return { ok: true, message: "It's yours to buy. Record the purchase here once you've ordered it." };
    const who = claim.claimedByPersonId ? await writer.getPerson(claim.claimedByPersonId) : null;
    return { ok: false, message: `${who?.realName ?? who?.displayName ?? claim.claimedBy} claimed it on ${formatDateTime(claim.claimedAt, appTimezone())}, so don't buy it too.` };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

/** Gives a claim back, once they say nothing was bought: their own, or (full admins) anyone's. */
export async function releaseOrderAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await assertFulfilment();
  const kind = kindOf(formData);
  const id = text(formData, "id");
  if (formData.get("nothingBought") !== "on") return { ok: false, message: "Tick that nothing was bought first." };
  try {
    const { released } = await (await getPointsWriter()).releaseOrder({ kind, id, actor: user.email, actorIsAdmin: isAdminAccess(user.access), nothingBought: true });
    revalidatePath("/admin/rewards/orders");
    if (kind === "request") revalidatePath(`/admin/redemptions/${id}`);
    return { ok: true, message: released ? "Released. Anyone who handles orders can claim it now." : "It wasn't claimed anymore. Nothing changed." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

/**
 * The claimant bought it: the store used, the order number and what we paid. It becomes ordered (a
 * request's points are spent, once) and the recipient gets a DM with its status link. A price above
 * what its points are worth has to be acknowledged; nobody is charged more points.
 */
export async function recordOrderAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  // Admins and rewards managers (the Order queue): requests and direct gifts alike.
  const user = await assertFulfilment();
  const kind = kindOf(formData);
  const id = text(formData, "id");
  const retailer = text(formData, "retailer");
  if (!retailer || retailer.length > 120) return { ok: false, message: "Enter the store you bought it from (up to 120 characters)." };
  const orderNumber = text(formData, "orderNumber");
  if (!orderNumber || orderNumber.length > 120) return { ok: false, message: "Enter the order number (up to 120 characters)." };
  const paid = parseCents(text(formData, "actualPaid"), { allowZero: true });
  if (paid === null) return { ok: false, message: "Enter what you paid, like 37.45 (tax and shipping in)." };
  try {
    const writer = await getPointsWriter();
    const done = await writer.recordPurchase({ kind, id, retailer, orderNumber, actualPaidCents: paid, overPriceOk: formData.get("overPriceOk") === "on", token: newStatusToken(), actor: user.email });
    if (done.overCents !== null) {
      return { ok: false, message: `${overPriceText(done.overCents, paid - done.overCents)} Tick that you know, then record it again.` };
    }
    const row = (done.redemption ?? done.gift)!;
    const dm = done.ordered ? await sendOrderDm({ store: writer, slack: getNotificationSlack() }, { kind, row }, "ordered") : null;
    afterOrderStep(writer, kind, id);
    if (!done.recorded && done.order) return { ok: true, message: alreadyOrderedText(done.order) };
    if (!done.ordered) return { ok: true, message: "Order details saved." };
    const spent = done.redemption ? `${done.redemption.points.toLocaleString("en-US")} points are now spent.` : "No points were spent (it's a direct gift).";
    return { ok: true, message: `Ordered. ${spent}${dm ? orderDmText(dm) : ""}` };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

/**
 * Shipped: the carrier with a tracking number or a link anyone can open; the recipient gets a DM. On
 * an order that already shipped it replaces the tracking (all of it), with no second DM.
 */
export async function shipOrderAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  // Admins and rewards managers (the Order queue): requests and direct gifts alike.
  const user = await assertFulfilment();
  const kind = kindOf(formData);
  const id = text(formData, "id");
  const parsed = parseTracking({
    carrier: text(formData, "trackingCarrier"),
    number: text(formData, "trackingNumber"),
    url: text(formData, "trackingUrl"),
    shareable: formData.get("shareable") === "on",
  });
  if (!parsed.ok) return parsed;
  try {
    const writer = await getPointsWriter();
    const done = await writer.shipOrder({ kind, id, ...parsed.tracking, actor: user.email });
    const row = (done.redemption ?? done.gift)!;
    const dm = done.shipped ? await sendOrderDm({ store: writer, slack: getNotificationSlack() }, { kind, row }, "shipped") : null;
    afterOrderStep(writer, kind, id);
    return { ok: true, message: done.shipped ? `Marked shipped.${dm ? orderDmText(dm) : ""}` : "Tracking replaced. The status page shows it now; no new DM was sent." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

/** Arrived (only after it shipped). */
export async function deliveredOrderAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  // Admins and rewards managers (the Order queue): requests and direct gifts alike.
  const user = await assertFulfilment();
  const kind = kindOf(formData);
  const id = text(formData, "id");
  try {
    const writer = await getPointsWriter();
    let row: Redemption | DirectGift;
    let changed = true;
    if (kind === "direct") {
      const done = await writer.finishDirectGift({ giftId: id, to: "delivered", actor: user.email });
      ({ gift: row, changed } = done);
    } else {
      // The queue's own orders only (a gift card is delivered from its request's page).
      const current = await writer.getRedemption(id);
      if (!current || !isQueuePrize((await writer.getPrize(current.prizeId))?.type)) return { ok: false, message: "That order isn't in the queue." };
      changed = current.status !== "delivered";
      row = changed ? await writer.transitionRedemption({ redemptionId: id, to: "delivered", actor: user.email }) : current;
    }
    if (!changed) return { ok: true, message: "Already delivered. Nothing changed." };
    const dm = await sendOrderDm({ store: writer, slack: getNotificationSlack() }, { kind, row }, "delivered");
    afterOrderStep(writer, kind, id);
    return { ok: true, message: `Marked delivered.${orderDmText(dm)}` };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

/** Sends a stage's DM again after it failed (never one that went out), also once the order has moved on. */
export async function retryOrderDmAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertFulfilment();
  const kind = kindOf(formData);
  const id = text(formData, "id");
  const stage = text(formData, "stage") as OrderDmStage;
  if (stage !== "ordered" && stage !== "shipped" && stage !== "delivered") return { ok: false, message: "Reload the page and try again." };
  try {
    const writer = await getPointsWriter();
    const row = kind === "direct" ? await writer.getDirectGift(id) : await writer.getRedemption(id);
    if (!row) return { ok: false, message: "That order doesn't exist." };
    // claimOrderDm() takes only a DM that's due: a stage the order reached, that never went out.
    const dm = await sendOrderDm({ store: writer, slack: getNotificationSlack() }, { kind, row }, stage, { retry: true });
    afterOrderStep(writer, kind, id);
    if (dm.status === "skipped") return { ok: true, message: "There's nothing to send: that DM already went out, or it's being sent now." };
    return dm.status === "sent" ? { ok: true, message: "Sent." } : { ok: false, message: `It didn't go out: ${dm.problem}` };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

/** A new status link for an order (the old one stops working), or its first one (an older order). Sends no DM. */
export async function replaceStatusLinkAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertFulfilment();
  const kind = kindOf(formData);
  const id = text(formData, "id");
  try {
    const url = await orderStatusUrl(await getPointsWriter(), { kind, id }, { replace: formData.get("replace") === "yes" });
    if (!url) return { ok: false, message: "This order has no status link: it isn't ordered yet, or it was delivered more than 90 days ago." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
  if (kind === "direct") revalidateGifts();
  else revalidateOrder(id);
  return { ok: true, message: formData.get("replace") === "yes" ? "Done. The old link doesn't work anymore." : "Done." };
}

// ---------------------------------------------------------------------------
// Direct gifts (no points)
// ---------------------------------------------------------------------------

function revalidateGifts() {
  revalidateShelf();
  revalidatePath("/admin/rewards/direct-gifts");
}

const REQUEST_KEY = /^[A-Za-z0-9-]{16,64}$/;

/** The review step for an address an admin types for a gift. */
export async function reviewGiftAddressAction(input: DeliveryInput): Promise<ReviewResult> {
  const admin = await assertAdmin();
  return reviewAs(adminReviewer(admin.email), input);
}

/**
 * Send a premium gift to a teammate with no points spent. The admin enters the
 * address, or the recipient gets a Slack DM with "Confirm shipping address" and the gift waits in
 * the Order queue until they do. The form's one-time key makes a double click one gift.
 */
export async function sendDirectGiftAction(_prev: DeliveryResult, formData: FormData): Promise<DeliveryResult> {
  const admin = await assertAdmin();
  const requestKey = text(formData, "requestKey");
  if (!REQUEST_KEY.test(requestKey)) return { ok: false, message: "This form is out of date. Reload the page and try again." };
  const personId = text(formData, "personId");
  const prizeId = text(formData, "prizeId");
  if (!personId) return { ok: false, message: "Pick who it's for." };
  if (!prizeId) return { ok: false, message: "Pick the gift." };
  let shipping: ConfirmedDelivery | null = null;
  let done;
  try {
    const writer = await getPointsWriter();
    const prize = await writer.getPrize(prizeId);
    if (prize && needsAnswer(prize)) return { ok: false, message: "This gift comes in sizes, and a direct gift can't ask for one. Pick another gift." };
    if (text(formData, "addressMode") === "enter") {
      // What this admin reviewed. It's for this gift only: the recipient's saved address isn't read or changed.
      const reviewed = await submittedDelivery(writer, adminReviewer(admin.email), formData);
      if (!reviewed.ok) return reviewed.result;
      shipping = reviewed.delivery;
    }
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
