/**
 * Prize photos (pure): the gallery cap, the per-request upload budget, the file-type sniff and the
 * gallery order helpers. Photos are `prize_images` rows (a Storage object in the private
 * kudos-prize-images bucket, or a URL), shown in `sort_order`; the first one is the cover.
 */
import type { PrizeImage } from "@/lib/domain/types";
import { ALLOWED_IMAGE_TYPES, MAX_IMAGE_BYTES } from "./prize-form";

/** The most photos a prize's gallery holds (existing + new). */
export const MAX_IMAGES_PER_PRIZE = 6;

/**
 * The most photo bytes one request may carry. Server actions accept up to 4 MB
 * (`experimental.serverActions.bodySizeLimit` in next.config.ts) and Vercel refuses request bodies
 * over about 4.5 MB, so the files of one save (or one gift of the import) stay under this, which
 * leaves room for the rest of the form.
 */
export const MAX_UPLOAD_BYTES_PER_REQUEST = 3.75 * 1024 * 1024;

/** What the photo fields say. */
export const PHOTO_HINT_TEXT = `PNG, JPG or WebP, up to 2 MB each, ${MAX_IMAGES_PER_PRIZE} photos max.`;

export const PHOTO_CAP_TEXT = `A gift holds up to ${MAX_IMAGES_PER_PRIZE} photos. Remove one first.`;
export const PHOTO_ORDER_CHANGED_TEXT = "The photos changed since this page loaded. Reload it and try again.";
export const UPLOAD_TOO_BIG_TEXT = "These photos add up to more than 3.75 MB. Upload fewer at a time (save, then add the rest).";

/** The generic seed placeholder (`/prize-placeholders/…`): a link row, not a real photo. */
export function isPlaceholderImage(image: Pick<PrizeImage, "storagePath" | "url">): boolean {
  return !image.storagePath && typeof image.url === "string" && image.url.startsWith("/prize-placeholders/");
}

/** The photos that count toward the cap (a placeholder is removed by the first real photo). */
export function realImages<T extends Pick<PrizeImage, "storagePath" | "url">>(images: readonly T[]): T[] {
  return images.filter((i) => !isPlaceholderImage(i));
}

/** "3 of 6 photos" (a placeholder doesn't count). */
export function photoCountText(images: readonly Pick<PrizeImage, "storagePath" | "url">[]): string {
  return `${realImages(images).length} of ${MAX_IMAGES_PER_PRIZE} photos`;
}

/** Why `adding` more photos don't fit next to `images` (null = they fit). */
export function photoCapProblem(images: readonly Pick<PrizeImage, "storagePath" | "url">[], adding: number): string | null {
  if (adding <= 0) return null;
  const have = realImages(images).length;
  if (have + adding <= MAX_IMAGES_PER_PRIZE) return null;
  const room = Math.max(MAX_IMAGES_PER_PRIZE - have, 0);
  return room === 0
    ? PHOTO_CAP_TEXT
    : `A gift holds up to ${MAX_IMAGES_PER_PRIZE} photos and this one has ${have}, so add up to ${room} more.`;
}

/**
 * The image type from the file's first bytes (PNG, JPEG, WebP or GIF), never from its name or the
 * type the browser claimed. null = not one of those.
 */
export function sniffImageType(head: Uint8Array): keyof typeof ALLOWED_IMAGE_TYPES | null {
  const at = (i: number) => head[i];
  const ascii = (from: number, text: string) => [...text].every((c, i) => at(from + i) === c.charCodeAt(0));
  if (at(0) === 0x89 && ascii(1, "PNG")) return "image/png";
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  if (ascii(0, "GIF8")) return "image/gif";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
  return null;
}

/** A photo's checks: 2 MB at most and a real PNG / JPEG / WebP / GIF body. Returns its type. */
export async function checkImageUpload(file: Blob): Promise<{ ok: true; contentType: string } | { ok: false; message: string }> {
  if (file.size > MAX_IMAGE_BYTES) return { ok: false, message: "Each image must be 2 MB or smaller." };
  const type = sniffImageType(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
  if (!type) return { ok: false, message: "Images must be PNG, JPEG, WebP or GIF." };
  return { ok: true, contentType: type };
}

/** The total bytes of `files`, refused over the per-request budget. */
export function uploadBudgetProblem(files: readonly { size: number }[]): string | null {
  return files.reduce((n, f) => n + f.size, 0) > MAX_UPLOAD_BYTES_PER_REQUEST ? UPLOAD_TOO_BIG_TEXT : null;
}

/** A photo alt text: one line, at most 200 characters (the column's limit). */
export function cleanAlt(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 200);
}

/**
 * Whether `ids` is exactly this prize's photos, each once (the reorder's fail-closed check: an id
 * of another prize, a missing one or a repeat refuses the whole order).
 */
export function isSameImageSet(images: readonly Pick<PrizeImage, "id">[], ids: readonly string[]): boolean {
  if (ids.length !== images.length || new Set(ids).size !== ids.length) return false;
  const have = new Set(images.map((i) => i.id));
  return ids.every((id) => have.has(id));
}

/** The gallery order after moving one photo: "up" / "down" one place, or "cover" (first). */
export function movedImageOrder(ids: readonly string[], imageId: string, move: "up" | "down" | "cover"): string[] | null {
  const from = ids.indexOf(imageId);
  if (from < 0) return null;
  const to = move === "cover" ? 0 : move === "up" ? from - 1 : from + 1;
  if (to < 0 || to >= ids.length || to === from) return [...ids];
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, imageId);
  return next;
}
