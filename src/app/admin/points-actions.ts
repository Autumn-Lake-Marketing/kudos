"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { assertAdmin } from "@/lib/auth/guards";
import { getAdminDeps, getNotificationSlack, getPointsWriter } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";
import type { RedemptionStatus } from "@/lib/domain/types";
import { fulfil } from "@/lib/fulfillment/fulfil";
import { parseTrackingUrl } from "@/lib/points/catalogue";
import { parsePointOptions } from "@/lib/points/math";
import {
  checkImageFile,
  duplicatePrizeInput,
  imagePath,
  isPrizeType,
  MAX_IMAGES_PER_SAVE,
  parseImageUrl,
  parsePrizeForm,
} from "@/lib/points/prize-form";
import { REDEMPTION_STATUSES } from "@/lib/points/redemptions";
import { notifyRequester } from "@/lib/redemptions/notify";
import type { ActionResult } from "./actions";

// Every action starts with assertAdmin(). Catalogue writes use the admin's own RLS-scoped store
// (admins-only policies, and admins-only Storage upload); points and redemption writes use the
// service-role writer, because only it may run the transactional Postgres functions.

const CHANNEL_ID = /^[CG][A-Z0-9]{6,}$/;

const text = (formData: FormData, name: string) => formData.get(name)?.toString().trim() ?? "";

function errorMessage(error: unknown): string {
  if (error instanceof PointsRuleError) return `${error.message.replace(/\.$/, "")}.`;
  return error instanceof Error ? error.message : String(error);
}

function revalidateShop() {
  for (const path of ["/admin/prizes", "/admin/redemptions", "/admin/points", "/prizes", "/redemptions", "/"]) revalidatePath(path);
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
  for (const file of files) {
    const problem = checkImageFile(file);
    if (problem) return { ok: false, message: `${file.name}: ${problem}` };
  }
  const imageUrl = parseImageUrl(text(formData, "imageUrl"));
  if (!imageUrl.ok) return imageUrl;
  const alt = text(formData, "imageAlt").slice(0, 200) || parsed.input.name;

  const id = text(formData, "id") || null;
  let prizeId: string;
  try {
    const { store } = await getAdminDeps();
    if (id) {
      const existing = await store.getPrize(id);
      if (!existing) return { ok: false, message: "That prize doesn't exist anymore." };
      if (existing.type !== type) return { ok: false, message: "A prize's type can't change. Duplicate it instead." };
    }
    prizeId = (await store.savePrize(id, parsed.input)).id;
    for (const file of files) {
      const path = imagePath(prizeId, file.type, randomUUID());
      await store.uploadPrizeImage(path, file, file.type);
      await store.addPrizeImage(prizeId, { storagePath: path, url: null, alt });
    }
    if (imageUrl.url) await store.addPrizeImage(prizeId, { storagePath: null, url: imageUrl.url, alt });
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidateShop();
  if (!id) redirect(`/admin/prizes/${prizeId}?saved=1`);
  revalidatePath(`/admin/prizes/${prizeId}`);
  return { ok: true, message: parsed.input.isPublished ? "Saved. It's live in the shop." : "Saved as a draft (not in the shop yet)." };
}

export async function removePrizeImageAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  try {
    const { store } = await getAdminDeps();
    await store.removePrizeImage(text(formData, "imageId"));
  } catch (error) {
    return { ok: false, message: `Couldn't remove: ${errorMessage(error)}` };
  }
  revalidateShop();
  revalidatePath(`/admin/prizes/${text(formData, "prizeId")}`);
  return { ok: true, message: "Photo removed." };
}

const FLAG_CHANGES = {
  publish: { isPublished: true },
  unpublish: { isPublished: false },
  archive: { isArchived: true },
  // Restored prizes come back as drafts, so nothing reappears in the shop by surprise.
  unarchive: { isArchived: false, isPublished: false },
} as const;

/** Publish / unpublish / archive (hides it from the shop, keeps its history) / unarchive. */
export async function setPrizeFlagsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const change = text(formData, "change") as keyof typeof FLAG_CHANGES;
  if (!(change in FLAG_CHANGES)) return { ok: false, message: "Unknown change." };
  try {
    const { store } = await getAdminDeps();
    await store.setPrizeFlags(text(formData, "id"), FLAG_CHANGES[change]);
  } catch (error) {
    return { ok: false, message: `Couldn't update: ${errorMessage(error)}` };
  }
  revalidateShop();
  revalidatePath(`/admin/prizes/${text(formData, "id")}`);
  const done = { publish: "Published.", unpublish: "Unpublished.", archive: "Archived.", unarchive: "Restored (still unpublished until you publish it)." };
  return { ok: true, message: done[change] };
}

/** Copies a prize (options, stock and photos) as an unpublished draft and opens it. */
export async function duplicatePrizeAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  let copyId: string;
  try {
    const { store } = await getAdminDeps();
    const prize = await store.getPrize(text(formData, "id"));
    if (!prize) return { ok: false, message: "That prize doesn't exist anymore." };
    copyId = (await store.savePrize(null, duplicatePrizeInput(prize))).id;
    for (const image of prize.images) {
      await store.addPrizeImage(copyId, { storagePath: image.storagePath, url: image.url, alt: image.alt });
    }
  } catch (error) {
    return { ok: false, message: `Couldn't duplicate: ${errorMessage(error)}` };
  }
  revalidateShop();
  redirect(`/admin/prizes/${copyId}?copied=1`);
}

// ---------------------------------------------------------------------------
// Fulfillment queue
// ---------------------------------------------------------------------------

/**
 * Moves a redemption along through its fulfillment provider (manual unless a stub's flag is on)
 * and DMs the requester. Declines return the held points; "ordered" makes the spend final;
 * declining after that is refused by the database.
 */
export async function transitionRedemptionAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const to = text(formData, "to") as RedemptionStatus;
  if (!REDEMPTION_STATUSES.includes(to) || to === "requested") return { ok: false, message: "Unknown status." };
  const tracking = parseTrackingUrl(text(formData, "trackingUrl"));
  if (!tracking.ok) return tracking;
  const note = text(formData, "note").slice(0, 1000) || null;
  const giftCardCode = text(formData, "giftCardCode").slice(0, 500) || null;
  const providerRef = text(formData, "providerRef").slice(0, 200) || null;

  let redemption;
  try {
    const writer = await getPointsWriter();
    redemption = await fulfil(writer, {
      redemptionId: text(formData, "id"),
      to,
      actor: admin.email,
      note,
      trackingUrl: tracking.url,
      giftCardCode,
      providerRef,
    });
    const slack = getNotificationSlack();
    if (slack) {
      const done = redemption;
      after(async () => {
        const result = await notifyRequester({ store: writer, slack }, done);
        if (result.errors.length > 0) console.error("redemption DM errors", done.id, result.errors);
      });
    }
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
  revalidateShop();
  revalidatePath(`/redemptions/${redemption.id}`);
  const messages: Record<Exclude<RedemptionStatus, "requested">, string> = {
    approved: "Approved. The points stay on hold.",
    declined: `Declined. ${redemption.points} points went back to their balance.`,
    ordered: `Marked ordered. ${redemption.points} points are now spent.`,
    shipped: giftCardCode ? "Code saved and sent to them." : "Marked shipped.",
    delivered: "Marked delivered.",
  };
  return { ok: true, message: `${messages[to]}${getNotificationSlack() ? " They'll get a Slack DM." : ""}` };
}

// ---------------------------------------------------------------------------
// Points
// ---------------------------------------------------------------------------

export async function adjustPointsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const amountText = text(formData, "amount").replace(/^\+/, "");
  if (!/^-?\d{1,7}$/.test(amountText) || Number(amountText) === 0) {
    return { ok: false, message: "Enter a whole number of points, like 50 or -20 (not 0)." };
  }
  const reason = text(formData, "reason");
  if (reason.length < 3 || reason.length > 500) return { ok: false, message: "Add a reason (3 to 500 characters); it's kept with the entry." };
  const personId = text(formData, "personId");
  if (!personId) return { ok: false, message: "Pick a person." };
  try {
    const writer = await getPointsWriter();
    await writer.adjustPoints({ personId, amount: Number(amountText), reason, actor: admin.email });
  } catch (error) {
    return { ok: false, message: `Couldn't adjust: ${errorMessage(error)}` };
  }
  revalidateShop();
  const n = Number(amountText);
  return { ok: true, message: `${n > 0 ? "Added" : "Removed"} ${Math.abs(n)} points.` };
}

export async function savePointsSettingsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const allowanceText = text(formData, "monthlyAllowance");
  if (!/^\d{1,6}$/.test(allowanceText) || Number(allowanceText) > 100_000) {
    return { ok: false, message: "The monthly allowance must be a whole number from 0 to 100,000." };
  }
  const options = parsePointOptions(text(formData, "pointOptions"));
  if (!options.ok) return options;
  const rateText = text(formData, "dollarsPerPoint").replace(/^\$/, "");
  if (!/^\d{1,4}(\.\d{1,4})?$/.test(rateText)) return { ok: false, message: "The point value must be a dollar amount like 0.10." };
  const channel = text(formData, "fulfillmentChannelId");
  if (channel && !CHANNEL_ID.test(channel)) return { ok: false, message: `“${channel}” doesn't look like a Slack channel ID (e.g. C0123456789).` };
  try {
    const { store } = await getAdminDeps();
    await store.updateSettings({
      pointsEnabled: formData.get("pointsEnabled") === "on",
      monthlyAllowance: Number(allowanceText),
      pointOptions: options.options,
      leaderboardEnabled: formData.get("leaderboardEnabled") === "on",
      dollarsPerPoint: Number(rateText),
      fulfillmentChannelId: channel || null,
    });
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidatePath("/admin/settings");
  revalidatePath("/", "layout");
  return { ok: true, message: "Points settings saved." };
}
