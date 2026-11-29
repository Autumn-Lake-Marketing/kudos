/**
 * Gallery writes shared by the prize form, the gallery controls and the photo import. Callers
 * check the admin first (assertAdmin() / assertSuperAdmin()) and pass the admin's own RLS-scoped
 * store, so the database's admins-only policies apply too.
 */
import { PointsRuleError, type KudosStore } from "@/lib/data/store";
import { isPlaceholderImage, MAX_IMAGES_PER_PRIZE } from "./prize-photos";

/** Runs a reorder that only tidies up: a gallery changed meanwhile is fine (the next one tidies it). */
async function tidyOrder(store: KudosStore, prizeId: string, ids: string[]): Promise<void> {
  try {
    await store.reorderPrizeImages(prizeId, ids);
  } catch (error) {
    if (!(error instanceof PointsRuleError)) throw error;
    console.warn("photo order not tidied (the gallery changed meanwhile)", prizeId);
  }
}

/** A prize's photos in the order every page shows them (sort_order, then id). */
function shownOrder<T extends { id: string; sortOrder: number }>(images: readonly T[]): T[] {
  return [...images].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
}

/**
 * Once a prize has a real photo, its generic seed placeholder goes: the placeholder rows are
 * removed and the rest are numbered 0..n-1 again (so the first real photo is the cover). Nothing
 * happens while the placeholder is all it has.
 */
export async function dropPlaceholderPhotos(store: KudosStore, prizeId: string): Promise<boolean> {
  const prize = await store.getPrize(prizeId);
  if (!prize) return false;
  const placeholders = prize.images.filter(isPlaceholderImage);
  const real = shownOrder(prize.images.filter((i) => !isPlaceholderImage(i)));
  if (placeholders.length === 0 || real.length === 0) return false;
  await store.removePrizeImages(prizeId, placeholders.map((i) => i.id));
  await tidyOrder(store, prizeId, real.map((i) => i.id));
  return true;
}

/**
 * The 6-photo cap after a write. It is checked before adding too, but two writes at the same
 * moment can both pass that check. So after adding, the gallery is read again and, if it now has
 * more than MAX_IMAGES_PER_PRIZE real photos, this request takes back its own new photos (row and
 * file) up to the excess, whatever their place. Every request does this after its own insert, so
 * the last one to check sees every insert and the gallery never stays over the cap; two racing
 * uploads may both be refused (both are told to try again). Returns how many were taken back.
 */
export async function keepPhotoCap(store: KudosStore, prizeId: string, addedIds: readonly string[]): Promise<number> {
  if (addedIds.length === 0) return 0;
  const prize = await store.getPrize(prizeId);
  if (!prize) return 0;
  const real = shownOrder(prize.images.filter((i) => !isPlaceholderImage(i)));
  const excess = real.length - MAX_IMAGES_PER_PRIZE;
  if (excess <= 0) return 0;
  // This request's own photos, the last shown first.
  const takeBack = real.filter((i) => addedIds.includes(i.id)).reverse().slice(0, excess);
  if (takeBack.length === 0) return 0;
  await store.removePrizeImages(prizeId, takeBack.map((i) => i.id));
  const files = takeBack.map((i) => i.storagePath).filter((p): p is string => Boolean(p));
  await store.removeUnusedPrizeImageObjects(prizeId, files).catch((error: unknown) => {
    console.error("photo file not removed", error instanceof Error ? error.message : error);
  });
  return takeBack.length;
}

/** Numbers a prize's photos 0..n-1 again in their shown order (after a removal leaves gaps). Best effort. */
export async function renumberPhotos(store: KudosStore, prizeId: string): Promise<void> {
  const prize = await store.getPrize(prizeId);
  if (!prize || prize.images.length === 0) return;
  const shown = shownOrder(prize.images);
  if (shown.every((image, n) => image.sortOrder === n)) return;
  await tidyOrder(store, prizeId, shown.map((i) => i.id));
}

/** Puts these photos first, in this order, and the rest after them as shown. Best effort. */
export async function putPhotosFirst(store: KudosStore, prizeId: string, firstIds: readonly string[]): Promise<void> {
  const prize = await store.getPrize(prizeId);
  if (!prize) return;
  const have = new Set(prize.images.map((i) => i.id));
  const first = firstIds.filter((id) => have.has(id));
  const rest = shownOrder(prize.images).filter((i) => !first.includes(i.id)).map((i) => i.id);
  await tidyOrder(store, prizeId, [...first, ...rest]);
}
