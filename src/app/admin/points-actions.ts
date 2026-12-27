"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { canManageGiving } from "@/lib/auth/authorize";
import { assertAdmin, assertFulfilment, assertSuperAdmin } from "@/lib/auth/guards";
import { getAdminDeps, getNotificationSlack, getPointsWriter } from "@/lib/data";
import { BULK_ADJUST_MAX, POINTS_ALREADY_RECORDED, POINTS_FORM_OUT_OF_DATE, POINTS_REQUEST_KEY, PointsRuleError, PRIZE_ORDER_CHANGED_TEXT } from "@/lib/data/store";
import type { KudosStore, PrizeImageInput, PrizeInput } from "@/lib/data/store";
import type { Prize, Redemption, RedemptionStatus } from "@/lib/domain/types";
import { checkVendorOrder, fulfil } from "@/lib/fulfillment/fulfil";
import { providerEnv } from "@/lib/fulfillment/registry";
import { catalogProduct, loadCatalog } from "@/lib/fulfillment/tremendous/catalog";
import { syncTremendousCatalog } from "@/lib/fulfillment/tremendous/sync";
import { storedGroup } from "@/lib/fulfillment/tremendous/sync-plan";
import { amountProblem, denominationProblem, fillRange, groupLabel, isGiftCardProduct, rangeProblem } from "@/lib/fulfillment/tremendous/catalog-items";
import { normalizeProductId, TREMENDOUS_ID } from "@/lib/fulfillment/tremendous/config";
import { blockedGroupText, isBlockedGroup, isGiftCardGroupId } from "@/lib/points/blocked-groups";
import { bulkResultMessage, parseBulkAmount } from "@/lib/points/bulk";
import { formatDenomination } from "@/lib/points/catalogue";
import { isQueuePrize } from "@/lib/premium/queue";
import { parseTrackingUrl } from "@/lib/premium/tracking";
import { orderDmText, sendOrderDm } from "@/lib/redemptions/order-dm";
import { STORE_PATHS } from "@/lib/shop/storefront";
import { GIVING_MODE_HELP, GIVING_MODE_LABELS, isAllowancePeriod, isGivingMode, ONLY_SUPER_ADMINS_LIMITS_TEXT } from "@/lib/points/giving";
import { parsePointOptions } from "@/lib/points/math";
import {
  duplicatePrizeInput,
  imagePath,
  isPrizeType,
  MAX_IMAGES_PER_SAVE,
  parseImageUrl,
  parsePrizeForm,
  prizeInputOf,
  CHOOSE_GIFT_CARD_TEXT,
  GIFT_CARD_GONE_TEXT,
  savedGiftCardProduct,
} from "@/lib/points/prize-form";
import { isOneStepRedemption, REDEMPTION_STATUSES } from "@/lib/points/redemptions";
import { dropPlaceholderPhotos, keepPhotoCap, renumberPhotos } from "@/lib/points/gallery";
import { checkImageUpload, cleanAlt, PHOTO_CAP_TEXT, photoCapProblem, uploadBudgetProblem } from "@/lib/points/prize-photos";
import { APPROVAL_MODE_LABELS, isApprovalMode, parseThreshold } from "@/lib/redemptions/approval-modes";
import { checkLowBalance } from "@/lib/redemptions/balance";
import { awaitsLinkDelivery, deliverGiftCardLink, type DeliveryResult } from "@/lib/redemptions/deliver";
import { alreadyHandledText, notifyRequester, refreshAdminMessages } from "@/lib/redemptions/notify";
import type { ActionResult } from "./actions";

// Every action starts with assertAdmin(), or assertSuperAdmin() for point limits, resets, the
// giving mode, adding or taking away points by hand and the Tremendous gift card sync (super admins
// and owners only). Catalogue writes use the admin's own RLS-scoped store
// (admins-only policies, and admins-only Storage upload); points and redemption writes and the
// gift card sync use the service-role writer, because only it may run the transactional Postgres
// functions.

const CHANNEL_ID = /^[CG][A-Z0-9]{6,}$/;

const text = (formData: FormData, name: string) => formData.get(name)?.toString().trim() ?? "";

function errorMessage(error: unknown): string {
  if (error instanceof PointsRuleError) return `${error.message.replace(/\.$/, "")}.`;
  return error instanceof Error ? error.message : String(error);
}

function revalidateShop() {
  for (const path of ["/admin/prizes", "/admin/redemptions", "/admin/points", "/admin/rewards/gift-shelf", "/prizes", "/rewards", "/redemptions", "/"]) revalidatePath(path);
  // The store's own pages (each category, All rewards, Featured and new).
  for (const path of STORE_PATHS) revalidatePath(path);
}

/** One prize's pages: its admin page, its Gift shelf page and its product page. */
function revalidatePrize(prizeId: string) {
  if (!prizeId) return;
  for (const path of [`/admin/prizes/${prizeId}`, `/admin/rewards/gift-shelf/${prizeId}`, `/rewards/${prizeId}`]) revalidatePath(path);
}

// ---------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------

/** Add prize wizard and edit form: details, cost/options, photos, publish. */
export async function savePrizeAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const type = text(formData, "type");
  if (!isPrizeType(type)) return { ok: false, message: "Pick a prize type first." };
  const parsed = parsePrizeForm(type, (name) => formData.get(name)?.toString() ?? "");
  if (!parsed.ok) return parsed;

  const files = formData.getAll("images").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > MAX_IMAGES_PER_SAVE) return { ok: false, message: `Upload up to ${MAX_IMAGES_PER_SAVE} photos at a time.` };
  const budget = uploadBudgetProblem(files);
  if (budget) return { ok: false, message: budget };
  // The type comes from the file's own bytes (never the name or what the browser said).
  const contentTypes: string[] = [];
  for (const file of files) {
    // Size and the real type from the bytes (whatever type, if any, the browser claimed).
    const sniffed = await checkImageUpload(file);
    if (!sniffed.ok) return { ok: false, message: `${file.name}: ${sniffed.message}` };
    contentTypes.push(sniffed.contentType);
  }
  const imageUrl = parseImageUrl(text(formData, "imageUrl"));
  if (!imageUrl.ok) return imageUrl;
  const alt = cleanAlt(text(formData, "imageAlt")) || parsed.input.name;
  const id = text(formData, "id") || null;
  const existing = id ? await (await getAdminDeps()).store.getPrize(id) : null;
  if (id && !existing) return { ok: false, message: "That prize doesn't exist anymore." };
  // A link the prize already shows (e.g. the edit form sent it again with another change) isn't added twice.
  if (imageUrl.url && existing?.images.some((i) => !i.storagePath && i.url === imageUrl.url)) imageUrl.url = null;
  // At most MAX_IMAGES_PER_PRIZE photos in all (a seed placeholder doesn't count: it goes).
  const adding = files.length + (imageUrl.url ? 1 : 0);
  const cap = photoCapProblem(existing?.images ?? [], adding);
  if (cap) return { ok: false, message: cap };
  // A premium gift's points change only on the Gift shelf (with a reason) or by accepting a price
  // review, never from this form: the saved points stay whatever the form sent.
  if (existing && existing.type === "premium_gift") parsed.input.pointCost = existing.pointCost;
  if (existing && type === "gift_card" && parsed.input.amountMode === "any") {
    // Any amount: the amounts table is hidden, so the saved amounts stay exactly as they are.
    parsed.input.denominations = prizeInputOf(existing).denominations;
  } else if (existing && type === "gift_card") {
    // A saved amount sent without a product (no card chosen in the form, e.g. a legacy card with
    // a different one per amount) keeps the one it has.
    const saved = new Map(existing.denominations.map((d) => [d.id, d.tremendousProductId]));
    parsed.input.denominations = parsed.input.denominations.map((d) =>
      d.tremendousProductId || !d.id ? d : { ...d, tremendousProductId: saved.get(d.id) ?? null },
    );
  }
  // Fixed amounts must be sold by their gift cards (checked when the catalogue is available;
  // cached, so usually no call at all).
  if (parsed.input.amountMode !== "any" && parsed.input.denominations.some((d) => d.tremendousProductId)) {
    const catalog = await loadCatalog(providerEnv());
    const problem = catalog.state === "ok" ? denominationProblem(parsed.input.denominations, catalog.products) : null;
    if (problem) return { ok: false, message: problem };
  }
  if (parsed.input.amountMode === "any") {
    const checked = await anyAmountRange(parsed.input, existing);
    if (!checked.ok) return checked;
    parsed.input.tremendousProductId = checked.productId;
    parsed.input.amountMinCents = checked.minCents;
    parsed.input.amountMaxCents = checked.maxCents;
  }
  // A gift card of a blocked group (food and drink: not kosher) can be a draft, never in the shop.
  if (type === "gift_card" && parsed.input.isPublished) {
    const { store } = await getAdminDeps();
    const blocked = await blockedCardProblem(store, { ...parsed.input, giftCardGroup: existing?.giftCardGroup ?? null });
    if (blocked) return { ok: false, message: `${blocked} Untick “Show in shop” to keep it as a draft.` };
  }
  // A new prize's id is picked here, so its photos can be uploaded first under it.
  const prizeId = id ?? randomUUID();
  let capped = 0;
  try {
    const { store } = await getAdminDeps();
    if (existing && existing.type !== type) return { ok: false, message: "A prize's type can't change. Duplicate it instead." };
    // Uploads first (a failed save leaves at most an unused file); then the prize, its options
    // and the new photos in one transaction (save_prize(), service role, after assertAdmin()).
    const images: PrizeImageInput[] = [];
    for (const [n, file] of files.entries()) {
      const path = imagePath(prizeId, contentTypes[n]!, randomUUID());
      await store.uploadPrizeImage(path, file, contentTypes[n]!);
      images.push({ storagePath: path, url: null, alt });
    }
    if (imageUrl.url) images.push({ storagePath: null, url: imageUrl.url, alt });
    const writer = await getPointsWriter();
    const saved = await writer.savePrize(id, parsed.input, { newId: prizeId, images });
    if (images.length > 0 && existing) {
      // Photos added at the same moment elsewhere may have filled the gallery: only this save's
      // own rows (its fresh Storage paths, and one new row for its link) can be taken back.
      const before = new Set(existing.images.map((i) => i.id));
      const uploaded = new Set(images.map((i) => i.storagePath).filter(Boolean));
      const ours = saved.images.filter((i) => i.storagePath && uploaded.has(i.storagePath)).map((i) => i.id);
      const link = imageUrl.url ? saved.images.find((i) => !before.has(i.id) && !i.storagePath && i.url === imageUrl.url) : undefined;
      capped = await keepPhotoCap(store, prizeId, link ? [...ours, link.id] : ours);
      // The first real photo replaces a gift's generic placeholder.
      await dropPlaceholderPhotos(store, prizeId);
    }
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidateShop();
  if (!id) redirect(`/admin/prizes/${prizeId}?saved=1`);
  revalidatePrize(prizeId);
  if (capped > 0) return { ok: false, message: `Saved, but ${PHOTO_CAP_TEXT.replace(" Remove one first.", "")} ${capped === 1 ? "One new photo wasn't" : `${capped} new photos weren't`} added.` };
  // Saving never changes archive or a hide by the catalog sync / a price check, so say where it stands.
  const where = !parsed.input.isPublished
    ? "Saved as a draft (not in the shop yet)."
    : existing?.isArchived
      ? "Saved (archived, so not in the shop)."
      : existing?.stockHidden
        ? "Saved (hidden from the shop for now)."
        : "Saved. It's live in the shop.";
  return { ok: true, message: where };
}

/**
 * Why this gift card can't go in the shop because its group is blocked (Settings'
 * blockedGiftCardGroups), or null. The group is the one its product has in the catalog now (cached;
 * no call with Tremendous off), else the one saved on the card.
 */
async function blockedCardProblem(
  store: KudosStore,
  card: Pick<Prize, "amountMode" | "giftCardGroup"> & { tremendousProductId?: string | null; denominations: readonly { isActive: boolean; tremendousProductId?: string | null }[] },
): Promise<string | null> {
  const { blockedGiftCardGroups } = await store.getSettings();
  if (blockedGiftCardGroups.length === 0) return null;
  // What it sells: its one product, or each active amount's.
  const ids = card.amountMode === "any" ? [card.tremendousProductId] : [...card.denominations.filter((d) => d.isActive).map((d) => d.tremendousProductId), card.tremendousProductId];
  const catalog = ids.some(Boolean) ? await loadCatalog(providerEnv()) : null;
  const products = catalog?.state === "ok" ? ids.flatMap((id) => catalogProduct(catalog, id) ?? []) : [];
  const groups = products.length > 0 ? products.map((p) => storedGroup(p.group)) : card.giftCardGroup ? [card.giftCardGroup] : [];
  const blocked = groups.find((g) => isBlockedGroup(g, blockedGiftCardGroups));
  return blocked ? blockedGroupText(blocked) : null;
}

/**
 * An any-amount gift card's product and range. The product: the one chosen in the form, else the
 * saved any-amount product, else the one all the saved amounts share (a card switched from fixed
 * amounts). The range: what the admin typed, an empty end filled from the gift card's own minimum
 * or maximum in the catalog. With the catalog loaded, every amount in it must be sold.
 */
async function anyAmountRange(
  input: PrizeInput,
  existing: Pick<Prize, "tremendousProductId" | "amountMinCents" | "amountMaxCents" | "denominations" | "amountMode"> | null,
): Promise<{ ok: true; productId: string; minCents: number; maxCents: number } | { ok: false; message: string }> {
  const productId = input.tremendousProductId ?? savedGiftCardProduct(existing);
  if (!productId) return { ok: false, message: CHOOSE_GIFT_CARD_TEXT };
  let min = input.amountMinCents ?? null;
  let max = input.amountMaxCents ?? null;
  const catalog = await loadCatalog(providerEnv());
  const product = catalog.state === "ok" ? catalogProduct(catalog, productId) : null;
  if (catalog.state === "ok" && !product) return { ok: false, message: GIFT_CARD_GONE_TEXT };
  if (product && product.bands.length > 0) {
    // Every amount in the range must be sold, not just its two ends (a card sold at set values
    // has gaps); an empty end comes from the band holding the other one, or its widest band.
    if (min === null || max === null) {
      const filled = fillRange(product, min, max);
      if (!filled) {
        // The typed end isn't inside any range it sells (rangeProblem() says which ones it does).
        const end = min ?? max ?? 1;
        return { ok: false, message: rangeProblem(product, end, end) ?? `${product.name} only comes in set amounts. Use fixed amounts for it.` };
      }
      ({ minCents: min, maxCents: max } = filled);
    }
    if (min > max) return { ok: false, message: "The lowest amount can't be more than the highest." };
    const problem = rangeProblem(product, min, max);
    if (problem) return { ok: false, message: problem };
  }
  // Not in the catalog right now (or no range listed): keep what was saved for an empty end.
  min ??= existing?.amountMinCents ?? null;
  max ??= existing?.amountMaxCents ?? null;
  if (min === null || max === null) return { ok: false, message: "Set the lowest and highest amount." };
  if (min > max) return { ok: false, message: "The lowest amount can't be more than the highest." };
  return { ok: true, productId, minCents: min, maxCents: max };
}

export async function removePrizeImageAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const prizeId = text(formData, "prizeId");
  const imageId = text(formData, "imageId");
  try {
    const { store } = await getAdminDeps();
    const image = prizeId ? (await store.getPrize(prizeId))?.images.find((i) => i.id === imageId) : undefined;
    if (prizeId) {
      await store.removePrizeImages(prizeId, [imageId]);
      // No gaps in the order (a photo added later must never share a place).
      await renumberPhotos(store, prizeId);
    } else await store.removePrizeImage(imageId);
    // Its file goes too, unless another prize (a copy) still shows it.
    if (image?.storagePath) {
      await store.removeUnusedPrizeImageObjects(prizeId, [image.storagePath]).catch((error: unknown) => {
        console.error("photo file not removed", error instanceof Error ? error.message : error);
      });
    }
  } catch (error) {
    return { ok: false, message: `Couldn't remove: ${errorMessage(error)}` };
  }
  revalidateShop();
  revalidatePrize(prizeId);
  return { ok: true, message: "Photo removed." };
}

const FLAG_CHANGES = {
  publish: { isPublished: true },
  unpublish: { isPublished: false },
  archive: { isArchived: true },
  // Restored prizes come back as drafts, so nothing reappears in the shop by surprise.
  unarchive: { isArchived: false, isPublished: false },
  // The Rewards home's Featured and new row (it shows only what the shop shows).
  feature: { isFeatured: true },
  unfeature: { isFeatured: false },
} as const;

/** The most prizes one reorder may send (well past any real catalogue). */
const MAX_REORDER = 10_000;

/**
 * Admin > Prizes drag and drop: the full new order of the prizes that aren't archived, saved in
 * one go (kudos_reorder_prizes(): the same set or nothing changes). Admins only, through their
 * own RLS-scoped store like every other catalogue write. Called with the ids, not a form.
 */
export async function reorderPrizesAction(ids: unknown): Promise<ActionResult> {
  await assertAdmin();
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_REORDER || !ids.every((id) => typeof id === "string" && id.length > 0 && id.length <= 64)) {
    return { ok: false, message: `${PRIZE_ORDER_CHANGED_TEXT}.` };
  }
  try {
    const { store } = await getAdminDeps();
    await store.reorderPrizes(ids as string[]);
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: errorMessage(error) };
    console.error("prize reorder failed", error instanceof Error ? error.message : error);
    return { ok: false, message: "Couldn't save the new order. Try again." };
  }
  revalidateShop();
  return { ok: true, message: "Saved" };
}

/** Publish / unpublish / archive (hides it from the shop, keeps its history) / unarchive / feature / unfeature. */
export async function setPrizeFlagsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const change = text(formData, "change") as keyof typeof FLAG_CHANGES;
  if (!(change in FLAG_CHANGES)) return { ok: false, message: "Unknown change." };
  try {
    const { store } = await getAdminDeps();
    if (change === "publish" || change === "unarchive") {
      const prize = await store.getPrize(text(formData, "id"));
      const blocked = prize?.type === "gift_card" ? await blockedCardProblem(store, prize) : null;
      if (blocked) return { ok: false, message: blocked };
    }
    await store.setPrizeFlags(text(formData, "id"), FLAG_CHANGES[change]);
  } catch (error) {
    return { ok: false, message: `Couldn't update: ${errorMessage(error)}` };
  }
  revalidateShop();
  revalidatePrize(text(formData, "id"));
  const done = {
    publish: "Published.",
    unpublish: "Unpublished.",
    archive: "Archived.",
    unarchive: "Restored (still unpublished until you publish it).",
    feature: "Featured: it leads Featured and new on the Rewards home while it's in the shop.",
    unfeature: "No longer featured.",
  };
  return { ok: true, message: done[change] };
}

/**
 * Admin > Prizes → Blocked gift card groups: blocks a group (its cards are archived in the same
 * step) or unblocks it (its archived cards stay archived until an admin restores them). Every admin,
 * checked here; saved with the service role (kudos_set_gift_card_group_block()).
 */
export async function setGiftCardGroupBlockAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const group = text(formData, "group");
  if (!isGiftCardGroupId(group)) return { ok: false, message: "Pick a gift card group." };
  const blocked = text(formData, "blocked") === "1";
  let done;
  try {
    done = await (await getPointsWriter()).setGiftCardGroupBlock(group, blocked);
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidateShop();
  const label = groupLabel(group);
  if (!blocked) return { ok: true, message: done.changed ? `${label} is unblocked. Restore the cards you want back from the Archived list.` : `${label} wasn't blocked.` };
  const left = done.archived > 0 ? ` ${done.archived.toLocaleString("en-US")} card${done.archived === 1 ? "" : "s"} left the shop.` : "";
  return { ok: true, message: `${label} is blocked.${left}` };
}

/** Copies a prize (options, stock and photos) as an unpublished draft and opens it. */
export async function duplicatePrizeAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  let copyId: string;
  try {
    const { store } = await getAdminDeps();
    const prize = await store.getPrize(text(formData, "id"));
    if (!prize) return { ok: false, message: "That prize doesn't exist anymore." };
    const images = prize.images.map((image) => ({ storagePath: image.storagePath, url: image.url, alt: image.alt }));
    copyId = (await (await getPointsWriter()).savePrize(null, duplicatePrizeInput(prize), { images })).id;
  } catch (error) {
    return { ok: false, message: `Couldn't duplicate: ${errorMessage(error)}` };
  }
  revalidateShop();
  redirect(`/admin/prizes/${copyId}?copied=1`);
}

// ---------------------------------------------------------------------------
// Fulfillment queue
// ---------------------------------------------------------------------------

/** Redraw the admins' Slack messages about a request after the response (who handled it, where it stands). */
function refreshAfter(writer: KudosStore, redemptionId: string) {
  const slack = getNotificationSlack();
  if (!slack) return;
  after(async () => {
    try {
      const result = await refreshAdminMessages({ store: writer, slack }, redemptionId);
      if (result.errors.length > 0) console.error("admin message update errors", redemptionId, result.errors);
    } catch (error) {
      console.error("admin message update failed", redemptionId, error instanceof Error ? error.name : typeof error);
    }
  });
}

/** After a Tremendous order: check the funding balance against the low balance alert (after the response). */
function lowBalanceAfter(writer: KudosStore, r: Redemption) {
  if (r.provider !== "tremendous") return;
  after(async () => {
    try {
      const result = await checkLowBalance({ store: writer, slack: getNotificationSlack() });
      if (result.errors.length > 0) console.error("low balance alert errors", result.errors);
    } catch (error) {
      console.error("low balance check failed", error instanceof Error ? error.name : typeof error);
    }
  });
}

/** DM the requester after the response is sent, if Slack is set up and the status actually moved. */
function dmAfter(writer: KudosStore, before: RedemptionStatus | null, done: Redemption): boolean {
  const slack = getNotificationSlack();
  if (!slack || before === done.status) return false;
  after(async () => {
    const result = await notifyRequester({ store: writer, slack }, done);
    if (result.errors.length > 0) console.error("redemption DM errors", done.id, result.errors);
  });
  return true;
}

/**
 * A Tremendous gift card whose link was just saved goes out now (one DM) and is marked delivered
 * once it's sent; anything else gets the usual status DM after the response.
 */
async function deliverOrDm(writer: KudosStore, before: RedemptionStatus | null, done: Redemption, actor: string): Promise<{ redemption: Redemption; dm: boolean; delivery: DeliveryResult | null }> {
  if (before !== "shipped" && awaitsLinkDelivery(done)) {
    const delivery = await deliverGiftCardLink({ store: writer, slack: getNotificationSlack() }, done, actor);
    return { redemption: delivery.redemption, dm: delivery.sent, delivery };
  }
  return { redemption: done, dm: dmAfter(writer, before, done), delivery: null };
}

/** "the gift card link was sent to them in a Slack DM, so it's marked delivered", or why not. */
function linkOutcome(delivery: DeliveryResult | null): string {
  if (!delivery) return "the gift card link was saved";
  if (delivery.sent && !delivery.problem) return "the gift card link was sent to them in a Slack DM, so it's marked delivered";
  if (delivery.sent) return `the gift card link was sent to them in a Slack DM, but ${delivery.problem}`;
  return `the gift card link was saved, but it couldn't be sent: ${delivery.problem}. Use “Send the link” to try again, or mark it delivered once they have it`;
}

/** "Send the link" on an ordered gift card: the link was fetched and saved; did it go out? */
function linkSavedMessage(delivery: DeliveryResult | null): string {
  if (!delivery) return "Link saved and shown on their redemption page";
  if (delivery.sent) return `Link saved and sent to them in a Slack DM, ${delivery.problem ? `but ${delivery.problem}` : "so it's marked delivered"}`;
  return `Link saved, but it couldn't be sent: ${delivery.problem}. Use “Send the link” to try again, or mark it delivered once they have it`;
}

/** What a vendor order step did, for the admin (never the link itself). */
function vendorOutcome(r: Redemption, delivery: DeliveryResult | null): ActionResult {
  const vendor = r.provider === "tremendous" ? "Tremendous" : r.provider;
  const ref = r.providerRef ? ` (order ${r.providerRef})` : "";
  if (r.status === "shipped" || r.status === "delivered") {
    return { ok: true, message: `Ordered from ${vendor}${ref}. ${r.points} points are now spent and ${linkOutcome(delivery)}.` };
  }
  if (r.status === "ordered") return { ok: true, message: `Ordered from ${vendor}${ref}. ${r.points} points are now spent. Use “Send the link” to send it.` };
  return { ok: true, message: `${r.providerMessage ?? `Waiting in ${vendor}.`} The points stay on hold.` };
}

/**
 * Moves a redemption along through its fulfillment provider (manual unless a vendor adapter's
 * flag is on) and DMs the requester. Declines return the held points; "ordered" makes the spend
 * final; declining after that is refused by the database. With Tremendous on, "ordered" on a
 * gift card buys it there and, once Tremendous completes it, saves and sends the link.
 */
export async function transitionRedemptionAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  // Admins and rewards managers (the request pages); everything else here is admins only.
  const admin = await assertFulfilment();
  const to = text(formData, "to") as RedemptionStatus;
  if (!REDEMPTION_STATUSES.includes(to) || to === "requested" || to === "cancelled") return { ok: false, message: "Unknown status." };
  const tracking = parseTrackingUrl(text(formData, "trackingUrl"));
  if (!tracking.ok) return tracking;
  const note = text(formData, "note").slice(0, 1000) || null;
  const giftCardCode = text(formData, "giftCardCode").slice(0, 500) || null;
  const providerRef = text(formData, "providerRef").slice(0, 200) || null;

  let redemption: Redemption;
  let dm = false;
  let delivery: DeliveryResult | null = null;
  try {
    const writer = await getPointsWriter();
    const id = text(formData, "id");
    const current = await writer.getRedemption(id);
    const before = current?.status ?? null;
    const shipped = current !== null && isQueuePrize((await writer.getPrize(current.prizeId))?.type);
    // A second "Mark delivered" on something we ship (a double click, a stale tab) changes nothing; say so.
    if (shipped && to === "delivered" && before === "delivered") return { ok: true, message: "Already delivered. Nothing changed." };
    // Premium gifts and apparel are claimed, bought and shipped in the Order queue, which records the
    // store, the order number, what we paid and the tracking. The database refuses it here too.
    // (Delivered too while it isn't shipped: that would skip the tracking and the member's DM.)
    if (shipped && (to === "ordered" || to === "shipped" || (to === "delivered" && before !== "shipped"))) {
      return { ok: false, message: "Claim, buy and ship this one in Rewards → Order queue (it records the store, the order number, what you paid and the tracking)." };
    }
    if (shipped && to === "delivered") {
      const done = await writer.transitionRedemption({ redemptionId: id, to, actor: admin.email, note });
      const sent = await sendOrderDm({ store: writer, slack: getNotificationSlack() }, { kind: "request", row: done }, "delivered");
      refreshAfter(writer, id);
      revalidateShop();
      for (const path of [`/redemptions/${id}`, `/admin/redemptions/${id}`, "/admin/rewards/orders"]) revalidatePath(path);
      return { ok: true, message: `Marked delivered.${orderDmText(sent)}` };
    }
    // A decision on a waiting request (Approve, or the Decline drawn while it was waiting): the same
    // row-locked step as the Slack buttons, so an admin here and one in Slack can't both act (the
    // second is told who did). Declining an approved one on purpose (its page showed "approved")
    // is the usual transition below.
    const from = text(formData, "from");
    if (to === "approved" || (to === "declined" && (before === "requested" || from === "requested"))) {
      const me = await writer.getPersonByEmail(admin.email);
      const acted = await writer.actOnRedemption({ redemptionId: id, action: to === "approved" ? "approve" : "decline", actor: admin.email, actorPersonId: me?.id ?? null, note });
      if (!acted.acted) {
        revalidateShop();
        revalidatePath(`/admin/redemptions/${id}`);
        refreshAfter(writer, id);
        const decider = acted.redemption.decidedByPersonId ? await writer.getPerson(acted.redemption.decidedByPersonId) : null;
        return { ok: true, message: `${alreadyHandledText(acted.redemption, decider)} Nothing changed.` };
      }
      ({ redemption, dm, delivery } = { redemption: acted.redemption, dm: dmAfter(writer, before, acted.redemption), delivery: null });
    } else {
      const done = await fulfil(writer, { redemptionId: id, to, actor: admin.email, note, trackingUrl: tracking.url, giftCardCode, providerRef });
      ({ redemption, dm, delivery } = await deliverOrDm(writer, before, done, admin.email));
      if (to === "ordered") lowBalanceAfter(writer, redemption);
    }
    refreshAfter(writer, id);
  } catch (error) {
    revalidateShop();
    return { ok: false, message: errorMessage(error) };
  }
  revalidateShop();
  revalidatePath(`/redemptions/${redemption.id}`);
  revalidatePath(`/admin/redemptions/${redemption.id}`);
  if (redemption.provider !== "manual" && (to === "ordered" || (to === "shipped" && redemption.providerStatus === "placed"))) {
    if (to === "shipped") return { ok: true, message: `${linkSavedMessage(delivery)}.` };
    return vendorOutcome(redemption, delivery);
  }
  const messages: Record<Exclude<RedemptionStatus, "requested">, string> = {
    approved: `Approved. Their points are set aside until it's ${isOneStepRedemption(redemption) ? "redeemed" : "ordered"}.`,
    declined: `Declined. ${redemption.points} points went back to their balance.`,
    ordered: `Marked ordered. ${redemption.points} points are now spent.`,
    shipped: giftCardCode ? "Code saved and sent to them." : "Marked shipped.",
    delivered: "Marked delivered.",
    cancelled: "Cancelled.",
  };
  return { ok: true, message: `${messages[to]}${dm ? " They'll get a Slack DM." : ""}` };
}

/**
 * Re-reads a vendor order that's waiting (approval, payment) or was interrupted, and finishes it
 * if it's done: marks it ordered (one spend), saves the link and DMs it. Never buys anything.
 */
export async function checkVendorOrderAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  // Admins and rewards managers (the request pages); everything else here is admins only.
  const admin = await assertFulfilment();
  let redemption: Redemption;
  let delivery: DeliveryResult | null = null;
  try {
    const writer = await getPointsWriter();
    const done = await checkVendorOrder(writer, { redemptionId: text(formData, "id"), actor: admin.email });
    ({ redemption, delivery } = await deliverOrDm(writer, "approved", done, admin.email));
    refreshAfter(writer, redemption.id);
    lowBalanceAfter(writer, redemption);
  } catch (error) {
    revalidateShop();
    return { ok: false, message: errorMessage(error) };
  }
  revalidateShop();
  revalidatePath(`/redemptions/${redemption.id}`);
  revalidatePath(`/admin/redemptions/${redemption.id}`);
  return vendorOutcome(redemption, delivery);
}

/**
 * "Send the link" for a Tremendous gift card whose link is saved but didn't reach them: DM it
 * again, and mark it delivered once it's sent. Never buys anything.
 */
export async function sendGiftCardLinkAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  // Admins and rewards managers (the request pages); everything else here is admins only.
  const admin = await assertFulfilment();
  let delivery: DeliveryResult;
  try {
    const writer = await getPointsWriter();
    const r = await writer.getRedemption(text(formData, "id"));
    if (!r) return { ok: false, message: "That redemption doesn't exist anymore." };
    if (!awaitsLinkDelivery(r)) return { ok: false, message: "Only a Tremendous gift card whose link is saved but not yet sent can be sent from here." };
    delivery = await deliverGiftCardLink({ store: writer, slack: getNotificationSlack() }, r, admin.email);
    refreshAfter(writer, r.id);
  } catch (error) {
    revalidateShop();
    return { ok: false, message: errorMessage(error) };
  }
  revalidateShop();
  revalidatePath(`/redemptions/${delivery.redemption.id}`);
  revalidatePath(`/admin/redemptions/${delivery.redemption.id}`);
  if (!delivery.sent) return { ok: false, message: `Couldn't send the link: ${delivery.problem}.` };
  return { ok: true, message: `${linkOutcome(delivery).replace(/^the gift card link was/, "The gift card link was")}.` };
}

/**
 * "Mark redeemed" on a custom prize or donation (a team lunch, extra PTO): ordered then delivered
 * in one database transaction, so the points are spent once and it ends "Redeemed". A repeat
 * (double click, second tab) finds it already redeemed and changes nothing.
 */
export async function redeemRedemptionAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  // Admins and rewards managers (the request pages); everything else here is admins only.
  const admin = await assertFulfilment();
  const id = text(formData, "id");
  const providerRef = text(formData, "providerRef").slice(0, 200) || null;
  let redemption: Redemption;
  let spent = false;
  let dm = false;
  try {
    const writer = await getPointsWriter();
    const before = await writer.getRedemption(id);
    if (!before) return { ok: false, message: "That redemption doesn't exist anymore." };
    if (before.status === "delivered") return { ok: true, message: "Already redeemed. Nothing changed." };
    const done = await writer.redeemRedemption({ redemptionId: id, actor: admin.email, providerRef });
    // Another click got there first (it was approved when we looked): nothing more to say or send.
    if (!done.redeemed) return { ok: true, message: "Already redeemed. Nothing changed." };
    redemption = done.redemption;
    spent = before.status === "approved";
    dm = dmAfter(writer, before.status, redemption);
    refreshAfter(writer, redemption.id);
  } catch (error) {
    revalidateShop();
    return { ok: false, message: errorMessage(error) };
  }
  revalidateShop();
  revalidatePath(`/redemptions/${redemption.id}`);
  revalidatePath(`/admin/redemptions/${redemption.id}`);
  return {
    ok: true,
    message: `Marked redeemed.${spent ? ` ${redemption.points} points are now spent.` : ""}${dm ? " They'll get a Slack DM." : ""}`,
  };
}

/**
 * Gift card prize page: link a product picked from the Tremendous catalogue to every amount
 * (`scope=all`) or to one amount (`scope=<amount id>`), after checking Tremendous sells them.
 */
export async function setPrizeProductAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const productId = normalizeProductId(text(formData, "productId"));
  if (!productId || !TREMENDOUS_ID.test(productId)) return { ok: false, message: "Pick a gift card from the catalog first." };
  const prizeId = text(formData, "prizeId");
  const scope = text(formData, "scope") || "all";
  let message: string;
  try {
    const { store } = await getAdminDeps();
    const prize = await store.getPrize(prizeId);
    if (!prize || prize.type !== "gift_card") return { ok: false, message: "That gift card doesn't exist anymore." };
    // A card in the shop can't be moved to a product of a blocked group.
    const blocked = prize.isPublished ? await blockedCardProblem(store, { amountMode: "any", giftCardGroup: null, tremendousProductId: productId, denominations: [] }) : null;
    if (blocked) return { ok: false, message: blocked };
    if (prize.amountMode === "any") {
      // Any amount: the product every amount is bought as; an unset range takes its own min and max.
      const catalog = await loadCatalog(providerEnv());
      if (catalog.state !== "ok") return { ok: false, message: catalog.message };
      const product = catalogProduct(catalog, productId);
      if (!product) return { ok: false, message: "That product isn't in the Tremendous catalog anymore. Refresh the catalog and pick again." };
      const range = await anyAmountRange({ ...prizeInputOf(prize), tremendousProductId: product.id, amountMinCents: prize.amountMinCents ?? null, amountMaxCents: prize.amountMaxCents ?? null }, prize);
      if (!range.ok) return range;
      await (await getPointsWriter()).savePrize(prize.id, { ...prizeInputOf(prize), tremendousProductId: product.id, amountMinCents: range.minCents, amountMaxCents: range.maxCents });
      revalidateShop();
      revalidatePrize(prizeId);
      return { ok: true, message: `Any amount from ${formatDenomination(range.minCents)} to ${formatDenomination(range.maxCents)} now uses ${product.name}.` };
    }
    const amounts = prize.denominations.filter((d) => d.isActive);
    const targets = scope === "all" ? amounts : amounts.filter((d) => d.id === scope);
    if (amounts.length === 0) return { ok: false, message: "Add an amount first (under Cost & options), then pick its gift card." };
    if (targets.length === 0) return { ok: false, message: "That amount isn't on this gift card anymore. Reload the page." };
    const catalog = await loadCatalog(providerEnv());
    if (catalog.state !== "ok") return { ok: false, message: catalog.message };
    const product = catalogProduct(catalog, productId);
    if (!product) return { ok: false, message: "That product isn't in the Tremendous catalog anymore. Refresh the catalog and pick again." };
    const problem = amountProblem(product, targets.map((d) => d.valueCents));
    if (problem) return { ok: false, message: scope === "all" && amounts.length > 1 ? `${problem} Change that amount, or link the others one at a time.` : problem };
    const chosen = new Set(targets.map((d) => d.id));
    await (await getPointsWriter()).savePrize(prize.id, {
      ...prizeInputOf(prize),
      denominations: amounts.map((d) => ({
        id: d.id,
        valueCents: d.valueCents,
        pointCost: d.pointCost,
        isActive: true,
        tremendousProductId: chosen.has(d.id) ? product.id : d.tremendousProductId,
      })),
    });
    message =
      scope === "all" ? `Every amount now uses ${product.name}.` : `The ${formatDenomination(targets[0]!.valueCents)} amount now uses ${product.name}.`;
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidateShop();
  revalidatePrize(prizeId);
  return { ok: true, message };
}

/** "Refresh catalog": reload the Tremendous catalogue now instead of waiting out the hour. */
export async function refreshTremendousCatalogAction(_prev: ActionResult, _formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const catalog = await loadCatalog(providerEnv(), { refresh: true });
  revalidatePath("/admin/prizes", "layout");
  if (catalog.state !== "ok") return { ok: false, message: catalog.message };
  if (catalog.warning) return { ok: false, message: catalog.warning };
  const n = catalog.products.filter(isGiftCardProduct).length;
  return { ok: true, message: `Catalog refreshed: ${n.toLocaleString("en-US")} gift card${n === 1 ? "" : "s"}.` };
}

// ---------------------------------------------------------------------------
// Points
// ---------------------------------------------------------------------------

export async function adjustPointsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  // Super admins and owners only: an admin adding points by hand would get around the limits a
  // super admin sets (and admin-only point giving).
  const admin = await assertSuperAdmin();
  const amountText = text(formData, "amount").replace(/^\+/, "");
  if (!/^-?\d{1,7}$/.test(amountText) || Number(amountText) === 0) {
    return { ok: false, message: "Enter a whole number of points, like 50 or -20 (not 0)." };
  }
  const reason = text(formData, "reason");
  if (reason.length < 3 || reason.length > 500) return { ok: false, message: "Add a reason (3 to 500 characters); it's kept with the entry." };
  const personId = text(formData, "personId");
  if (!personId) return { ok: false, message: "Pick a person." };
  const requestKey = text(formData, "requestKey");
  if (!POINTS_REQUEST_KEY.test(requestKey)) return { ok: false, message: POINTS_FORM_OUT_OF_DATE };
  let created: boolean;
  try {
    const writer = await getPointsWriter();
    ({ created } = await writer.adjustPointsOnce({ personId, amount: Number(amountText), reason, actor: admin.email, requestKey }));
  } catch (error) {
    return { ok: false, message: `Couldn't adjust: ${errorMessage(error)}` };
  }
  // The same form sent again (a double submit, a refresh, a second tab): nothing new was written.
  if (!created) return { ok: true, message: POINTS_ALREADY_RECORDED };
  // Only the pages that show balances (an adjustment changes nothing else).
  for (const path of ["/admin/points", "/prizes", "/"]) revalidatePath(path);
  const n = Number(amountText);
  return { ok: true, message: `${n > 0 ? "Added" : "Removed"} ${Math.abs(n)} points.` };
}

/**
 * Admin > Points > Give points: the same amount and reason for everyone picked, as one ledger
 * entry each, all or nothing (adjust_points_bulk()). Person ids come from the form, but only an
 * admin can call this and the database checks every one.
 */
export async function bulkAdjustPointsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  // Super admins and owners only, like a single adjustment.
  const admin = await assertSuperAdmin();
  const personIds = [...new Set(formData.getAll("personId").map(String).filter(Boolean))];
  if (personIds.length === 0) return { ok: false, message: "Pick at least one person." };
  if (personIds.length > BULK_ADJUST_MAX) return { ok: false, message: `Pick at most ${BULK_ADJUST_MAX} people at once.` };
  const amount = parseBulkAmount(text(formData, "amount"));
  if (amount === null) return { ok: false, message: "Enter a whole number of points, like 25 or -10 (not 0)." };
  const reason = text(formData, "reason");
  if (reason.length < 3 || reason.length > 500) return { ok: false, message: "Add a reason (3 to 500 characters); it's kept with every entry." };
  const requestKey = text(formData, "requestKey");
  if (!POINTS_REQUEST_KEY.test(requestKey)) return { ok: false, message: POINTS_FORM_OUT_OF_DATE };
  let written: number;
  try {
    const writer = await getPointsWriter();
    const done = await writer.adjustPointsBulkOnce({ personIds, amount, reason, actor: admin.email, requestKey });
    if (!done.created) return { ok: true, message: POINTS_ALREADY_RECORDED };
    written = done.entries.length;
  } catch (error) {
    return { ok: false, message: `Nothing was changed: ${errorMessage(error).replace(/, so nothing was changed/, "")}` };
  }
  for (const path of ["/admin/points", "/prizes", "/"]) revalidatePath(path);
  return { ok: true, message: bulkResultMessage(amount, written) };
}

/**
 * Admin > Settings → Points & prizes. Every admin saves the points switch, point options, point
 * value, leaderboard and prize requests channel. The giving limits in the same
 * form (default giving on/off, default allowance, reset period) are super admins and owners only:
 * for anyone else they're shown read-only (not sent), and a changed value is refused. A limit
 * left out of the form keeps its saved value.
 */
export async function savePointsSettingsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const allowanceText = text(formData, "monthlyAllowance");
  if (allowanceText && (!/^\d{1,6}$/.test(allowanceText) || Number(allowanceText) > 100_000)) {
    return { ok: false, message: "The monthly allowance must be a whole number from 0 to 100,000." };
  }
  const options = parsePointOptions(text(formData, "pointOptions"));
  if (!options.ok) return options;
  const rateText = text(formData, "dollarsPerPoint").replace(/^\$/, "");
  if (!/^\d{1,4}(\.\d{1,4})?$/.test(rateText)) return { ok: false, message: "The point value must be a dollar amount like 0.10." };
  const channel = text(formData, "fulfillmentChannelId");
  if (channel && !CHANNEL_ID.test(channel)) return { ok: false, message: `“${channel}” doesn't look like a Slack channel ID (e.g. C0123456789).` };
  // The giving and gift-card choices are selects; one left out of the form keeps its saved value.
  const givingDefault = text(formData, "givingEnabledDefault");
  if (givingDefault && givingDefault !== "on" && givingDefault !== "off") return { ok: false, message: "Pick whether giving is on or off by default." };
  const period = text(formData, "allowancePeriod");
  if (period && !isAllowancePeriod(period)) return { ok: false, message: "Pick how often allowances reset." };
  const limits = {
    ...(allowanceText ? { monthlyAllowance: Number(allowanceText) } : {}),
    ...(givingDefault ? { givingEnabledDefault: givingDefault === "on" } : {}),
    ...(period && isAllowancePeriod(period) ? { allowancePeriod: period } : {}),
  };
  try {
    const { store } = await getAdminDeps();
    if (!canManageGiving(admin)) {
      // A regular admin: the limits are read-only (the database refuses them too).
      const saved = await store.getSettings();
      const changed = (Object.keys(limits) as (keyof typeof limits)[]).some((k) => limits[k] !== saved[k]);
      if (changed) return { ok: false, message: ONLY_SUPER_ADMINS_LIMITS_TEXT };
    }
    await store.updateSettings({
      pointsEnabled: formData.get("pointsEnabled") === "on",
      pointOptions: options.options,
      leaderboardEnabled: formData.get("leaderboardEnabled") === "on",
      dollarsPerPoint: Number(rateText),
      fulfillmentChannelId: channel || null,
      ...(canManageGiving(admin) ? limits : {}),
    });
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidatePath("/admin/settings");
  revalidatePath("/", "layout");
  return { ok: true, message: "Points settings saved." };
}

/**
 * Admin > Settings → Prize requests: how requests are approved (manual / approve automatically and
 * tell admins / approve automatically, no DMs) and the Tremendous low balance alert (USD, empty =
 * off). Super admins and owners only (assertSuperAdmin(); the database's settings trigger says the
 * same). A changed threshold re-arms the alert, so the new amount alerts on its own.
 */
export async function saveRedemptionSettingsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertSuperAdmin();
  const mode = text(formData, "redemptionApprovalMode");
  if (!isApprovalMode(mode)) return { ok: false, message: "Pick how prize requests are approved." };
  const threshold = parseThreshold(text(formData, "lowBalanceThreshold"));
  if (threshold === undefined) return { ok: false, message: "The low balance alert must be a dollar amount like 100 or 250.50 (or empty for off)." };
  try {
    const { store } = await getAdminDeps();
    const saved = await store.getSettings();
    await store.updateSettings({
      redemptionApprovalMode: mode,
      lowBalanceThreshold: threshold,
      ...(threshold !== saved.lowBalanceThreshold ? { lowBalanceAlertedAt: null } : {}),
    });
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidatePath("/admin/settings");
  revalidatePath("/admin/redemptions");
  const alert = threshold === null ? "The low balance alert is off." : `Admins are told when the Tremendous balance drops below $${threshold.toFixed(2)}.`;
  return { ok: true, message: `Saved: ${APPROVAL_MODE_LABELS[mode]}. ${alert}` };
}

/**
 * The company giving mode (Admin > Settings → Point giving): "Admin-only point giving" or
 * "Everyone point giving". Super admins and owners only. `givingMode` is the mode to set, so
 * sending the same form twice changes nothing more.
 */
export async function setGivingModeAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertSuperAdmin();
  const mode = text(formData, "givingMode");
  if (!isGivingMode(mode)) return { ok: false, message: `Pick “${GIVING_MODE_LABELS.admins_only}” or “${GIVING_MODE_LABELS.everyone}”.` };
  try {
    const { store } = await getAdminDeps();
    await store.updateSettings({ givingMode: mode });
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidatePath("/admin/settings");
  revalidatePath("/admin/points");
  revalidatePath("/", "layout");
  return { ok: true, message: `Saved: ${GIVING_MODE_LABELS[mode]}. ${GIVING_MODE_HELP[mode]}` };
}

// ---------------------------------------------------------------------------
// Giving allowances
// ---------------------------------------------------------------------------

/**
 * One person's giving: on/off, and when on, their own amount and reset period (blank = the
 * company default). Their last reset and role are kept. Super admins and owners only.
 */
export async function savePersonGivingAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertSuperAdmin();
  const personId = text(formData, "personId");
  if (!personId) return { ok: false, message: "Missing person." };
  const canGive = formData.get("canGive") === "on";
  const amountText = text(formData, "allowance");
  if (amountText && (!/^\d{1,6}$/.test(amountText) || Number(amountText) > 100_000)) {
    return { ok: false, message: "The allowance must be a whole number from 0 to 100,000 (or blank for the company default)." };
  }
  const period = text(formData, "resetPeriod");
  if (period && !isAllowancePeriod(period)) return { ok: false, message: "Pick how often their allowance resets." };
  let name = "them";
  try {
    const { store } = await getAdminDeps();
    const person = await store.getPerson(personId);
    if (!person) return { ok: false, message: "That person isn't in the directory anymore." };
    name = person.realName ?? person.displayName;
    const own = await store.getPersonGiving(personId);
    await store.savePersonGiving({
      personId,
      canGive,
      // Off: the amount and period fields are hidden, so keep whatever was saved before.
      allowance: canGive ? (amountText ? Number(amountText) : null) : (own?.allowance ?? null),
      resetPeriod: canGive ? (period && isAllowancePeriod(period) ? period : null) : (own?.resetPeriod ?? null),
    });
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidatePath("/admin/points");
  revalidatePath("/");
  return { ok: true, message: canGive ? `Saved. ${name} can give points.` : `Saved. Giving points is off for ${name}; they can still send kudos.` };
}

/** Starts a fresh allowance now, for one person or everyone (super admins and owners only). Points already given stay given. */
export async function resetAllowancesAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertSuperAdmin();
  const personId = text(formData, "personId") || null;
  try {
    const { store } = await getAdminDeps();
    if (personId && !(await store.getPerson(personId))) return { ok: false, message: "That person isn't in the directory anymore." };
    await store.resetAllowances(personId);
  } catch (error) {
    return { ok: false, message: `Couldn't reset: ${errorMessage(error)}` };
  }
  revalidatePath("/admin/points");
  revalidatePath("/admin/settings");
  revalidatePath("/");
  return { ok: true, message: personId ? "Reset. Their allowance starts fresh from now." : "Reset. Everyone's allowance starts fresh from now." };
}

/**
 * Admin > Rewards → "Sync all gift cards" (super admins and owners only, checked here; the page
 * shows the button only to them): every US-dollar Tremendous gift card for the US becomes a
 * published gift card, cards we have get the catalogue's details, gone ones are hidden. The same
 * sync as the daily cron, with the service-role store after assertSuperAdmin().
 */
export async function syncGiftCardsAction(_prev: ActionResult, _formData: FormData): Promise<ActionResult> {
  await assertSuperAdmin();
  const result = await syncTremendousCatalog(providerEnv(), await getPointsWriter());
  if (result.ok) {
    if (result.errors.length > 0) console.error("gift card sync errors", result.errors);
    revalidateShop();
    revalidatePath("/rewards");
  }
  return { ok: result.ok && result.counts.failed === 0, message: result.message };
}
