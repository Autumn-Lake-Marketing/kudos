"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { assertAdmin } from "@/lib/auth/guards";
import { getAdminDeps } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";
import { dropPlaceholderPhotos, keepPhotoCap } from "@/lib/points/gallery";
import { imagePath } from "@/lib/points/prize-form";
import { checkImageUpload, cleanAlt, isSameImageSet, movedImageOrder, PHOTO_CAP_TEXT, PHOTO_ORDER_CHANGED_TEXT, photoCapProblem } from "@/lib/points/prize-photos";
import type { ActionResult } from "../actions";

// The gallery on Admin > Prizes > a prize: add one photo per request, reorder (drag, or Move up /
// down / Make cover), edit a photo's description. Every action starts with assertAdmin() and
// writes through the admin's own RLS-scoped store (admins-only policies on prize_images and the
// kudos-prize-images bucket), like removePrizeImageAction.

const text = (formData: FormData, name: string) => formData.get(name)?.toString().trim() ?? "";
const ID = /^[A-Za-z0-9-]{1,64}$/;

function revalidateGallery(prizeId: string) {
  for (const path of ["/admin/prizes", "/admin/rewards/gift-shelf", "/rewards", "/prizes", "/"]) revalidatePath(path);
  revalidatePath(`/admin/prizes/${prizeId}`);
  revalidatePath(`/admin/rewards/gift-shelf/${prizeId}`);
  revalidatePath(`/rewards/${prizeId}`);
}

function failure(error: unknown, what: string): ActionResult {
  if (error instanceof PointsRuleError) return { ok: false, message: error.message };
  console.error(`${what} failed`, error instanceof Error ? error.message : error);
  return { ok: false, message: `Couldn't ${what}. Try again.` };
}

/** One new photo (one per request, so no upload goes over the body limit). */
export async function addPrizePhotoAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const prizeId = text(formData, "prizeId");
  const photo = formData.get("photo");
  if (!ID.test(prizeId)) return { ok: false, message: "That prize doesn't exist anymore." };
  if (!(photo instanceof File) || photo.size === 0) return { ok: false, message: "Pick a photo first." };
  const checked = await checkImageUpload(photo);
  if (!checked.ok) return { ok: false, message: `${photo.name}: ${checked.message}` };
  try {
    const { store } = await getAdminDeps();
    const prize = await store.getPrize(prizeId);
    if (!prize) return { ok: false, message: "That prize doesn't exist anymore." };
    const cap = photoCapProblem(prize.images, 1);
    if (cap) return { ok: false, message: cap };
    const path = imagePath(prizeId, checked.contentType, randomUUID());
    await store.uploadPrizeImage(path, photo, checked.contentType);
    const added = await store.addPrizeImages(prizeId, [{ storagePath: path, url: null, alt: cleanAlt(text(formData, "alt")) || prize.name }]);
    // Another upload at the same moment may have taken the last place.
    if ((await keepPhotoCap(store, prizeId, added.map((i) => i.id))) > 0) {
      revalidateGallery(prizeId);
      return { ok: false, message: `${PHOTO_CAP_TEXT} (Another photo may have been added at the same moment: reload and try again.)` };
    }
    await dropPlaceholderPhotos(store, prizeId);
  } catch (error) {
    return failure(error, "add the photo");
  }
  revalidateGallery(prizeId);
  return { ok: true, message: "Photo added." };
}

/** Drag and drop: the whole new order at once (fails closed on any id that isn't this prize's). */
export async function reorderPrizeImagesAction(prizeId: unknown, ids: unknown): Promise<ActionResult> {
  await assertAdmin();
  if (typeof prizeId !== "string" || !ID.test(prizeId) || !Array.isArray(ids) || ids.length === 0 || ids.length > 50 || !ids.every((id) => typeof id === "string" && ID.test(id))) {
    return { ok: false, message: PHOTO_ORDER_CHANGED_TEXT };
  }
  try {
    const { store } = await getAdminDeps();
    await store.reorderPrizeImages(prizeId, ids as string[]);
  } catch (error) {
    return failure(error, "save the photo order");
  }
  revalidateGallery(prizeId);
  return { ok: true, message: "Saved" };
}

/** Move up / Move down / Make cover (forms, so they work without JavaScript too). */
export async function movePrizeImageAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const prizeId = text(formData, "prizeId");
  const imageId = text(formData, "imageId");
  const move = text(formData, "move");
  if (move !== "up" && move !== "down" && move !== "cover") return { ok: false, message: "Unknown move." };
  try {
    const { store } = await getAdminDeps();
    const prize = ID.test(prizeId) ? await store.getPrize(prizeId) : null;
    const ids = prize?.images.map((i) => i.id) ?? [];
    const next = movedImageOrder(ids, imageId, move);
    if (!prize || !next || !isSameImageSet(prize.images, next)) return { ok: false, message: PHOTO_ORDER_CHANGED_TEXT };
    await store.reorderPrizeImages(prizeId, next);
  } catch (error) {
    return failure(error, "move the photo");
  }
  revalidateGallery(prizeId);
  return { ok: true, message: move === "cover" ? "That photo is the cover now." : "Moved." };
}

/** A photo's description (its alt text). */
export async function savePrizeImageAltAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const prizeId = text(formData, "prizeId");
  const imageId = text(formData, "imageId");
  const alt = cleanAlt(text(formData, "alt"));
  if (!ID.test(prizeId) || !ID.test(imageId)) return { ok: false, message: PHOTO_ORDER_CHANGED_TEXT };
  try {
    const { store } = await getAdminDeps();
    await store.setPrizeImageAlt(prizeId, imageId, alt);
  } catch (error) {
    return failure(error, "save the photo description");
  }
  revalidateGallery(prizeId);
  return { ok: true, message: "Saved." };
}
