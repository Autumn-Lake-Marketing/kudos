/**
 * Gallery writes shared by the prize form, the gallery controls and the photo import. Callers
 * check the admin first (assertAdmin() / assertSuperAdmin()) and pass the admin's own RLS-scoped
 * store, so the database's admins-only policies apply too.
 */
import type { KudosStore } from "@/lib/data/store";
import { isPlaceholderImage, MAX_IMAGES_PER_PRIZE } from "./prize-photos";

/**
 * Once a prize has a real photo, its generic seed placeholder goes: the placeholder rows are
 * removed and the rest are numbered 0..n-1 again (so the first real photo is the cover). Nothing
 * happens while the placeholder is all it has.
 */
export async function dropPlaceholderPhotos(store: KudosStore, prizeId: string): Promise<boolean> {
  const prize = await store.getPrize(prizeId);
  if (!prize) return false;
  const placeholders = prize.images.filter(isPlaceholderImage);
  const real = prize.images.filter((i) => !isPlaceholderImage(i));
  if (placeholders.length === 0 || real.length === 0) return false;
  await store.removePrizeImages(prizeId, placeholders.map((i) => i.id));
  await store.reorderPrizeImages(prizeId, real.map((i) => i.id));
  return true;
}

/** The gallery's real photos in display order (sort_order, then id, as every page shows them). */
function ordered<T extends { id: string; sortOrder: number; storagePath: string | null; url: string | null }>(images: readonly T[]): T[] {
  return images.filter((i) => !isPlaceholderImage(i)).sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
}

/**
 * The 6-photo cap after a write: checked before adding too, but two uploads at the same moment can
 * both pass that check. Re-read the gallery; any of `addedIds` past the first
 * MAX_IMAGES_PER_PRIZE real photos is taken back (row and file), so of two racing uploads exactly
 * one keeps its photo. Returns how many were taken back (0 = all kept).
 */
export async function keepPhotoCap(store: KudosStore, prizeId: string, addedIds: readonly string[]): Promise<number> {
  const prize = await store.getPrize(prizeId);
  if (!prize) return 0;
  const over = ordered(prize.images).slice(MAX_IMAGES_PER_PRIZE).filter((i) => addedIds.includes(i.id));
  if (over.length === 0) return 0;
  await store.removePrizeImages(prizeId, over.map((i) => i.id));
  const files = over.map((i) => i.storagePath).filter((p): p is string => Boolean(p));
  await store.removeUnusedPrizeImageObjects(prizeId, files).catch((error: unknown) => {
    console.error("photo file not removed", error instanceof Error ? error.message : error);
  });
  return over.length;
}

/** Numbers a prize's photos 0..n-1 again in their shown order (after a removal leaves gaps). */
export async function renumberPhotos(store: KudosStore, prizeId: string): Promise<void> {
  const prize = await store.getPrize(prizeId);
  if (!prize || prize.images.length === 0) return;
  const shown = [...prize.images].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
  if (shown.every((image, n) => image.sortOrder === n)) return;
  await store.reorderPrizeImages(prizeId, shown.map((i) => i.id));
}
