/**
 * Gallery writes shared by the prize form, the gallery controls and the photo import. Callers
 * check the admin first (assertAdmin() / assertSuperAdmin()) and pass the admin's own RLS-scoped
 * store, so the database's admins-only policies apply too.
 */
import type { KudosStore } from "@/lib/data/store";
import { isPlaceholderImage } from "./prize-photos";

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
