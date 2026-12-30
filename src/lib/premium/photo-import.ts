/**
 * The gift photo import (Admin > Rewards > Gift shelf > Import photos), pure rules shared by the
 * browser (reading the picked folder) and the server action (which checks everything again).
 *
 * The folder holds `descriptions.json` (`items[]`: `slug`, `description`, `highlights[]`,
 * `images[]` = paths like `<slug>/01.jpg` in gallery order, 01 the cover) and the photos. A slug
 * matches a premium gift's `prize_sourcing.seed_key`. Files not listed in the JSON are ignored.
 */
import { MAX_IMAGES_PER_PRIZE } from "@/lib/points/prize-photos";

export const IMPORT_MANIFEST = "descriptions.json";
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FILE = /^(\d{2})\.(jpg|png|webp)$/;
/** The type each accepted extension must really be (sniffed from the bytes on the server). */
export const IMPORT_TYPES: Readonly<Record<string, string>> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };
export const MAX_HIGHLIGHTS = 10;
const MAX_TEXT = 2000;

export interface ImportItem {
  slug: string;
  description: string;
  highlights: string[];
  /** `<slug>/NN.ext`, in gallery order. */
  images: string[];
}

export function isImportSlug(slug: unknown): slug is string {
  return typeof slug === "string" && slug.length <= 80 && SLUG.test(slug);
}

/**
 * One listed photo path: `<slug>/NN.(jpg|png|webp)` under the gift's own folder, only
 * `[a-z0-9-]` in the folder name, no `..`, no absolute or backslash paths.
 */
export function checkImportPath(path: unknown, slug: string): { ok: true; number: string; ext: string } | { ok: false; message: string } {
  if (typeof path !== "string" || path.length > 200) return { ok: false, message: "Photo paths must be text." };
  if (path.includes("..") || path.includes("\\") || path.startsWith("/") || path.includes("\0")) return { ok: false, message: `${path}: paths can't leave the gift's folder.` };
  const parts = path.split("/");
  if (parts.length !== 2 || parts[0] !== slug) return { ok: false, message: `${path}: photos go in the gift's own folder (${slug}/01.jpg).` };
  const m = FILE.exec(parts[1]!);
  if (!m) return { ok: false, message: `${path}: photo names are two digits and .jpg, .png or .webp (like 01.jpg).` };
  return { ok: true, number: m[1]!, ext: m[2]! };
}

/** Problems with one item's own fields (not its files). */
export function checkImportItem(raw: unknown): { ok: true; item: ImportItem } | { ok: false; slug: string; message: string } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const slug: string = typeof r.slug === "string" ? r.slug : "";
  if (!isImportSlug(slug)) return { ok: false, slug: String(slug).slice(0, 80) || "(no slug)", message: "The slug may only use a-z, 0-9 and dashes." };
  if (r.description !== undefined && typeof r.description !== "string") return { ok: false, slug, message: "The description must be text." };
  const highlights = r.highlights ?? [];
  if (!Array.isArray(highlights) || highlights.length > MAX_HIGHLIGHTS || !highlights.every((h) => typeof h === "string" && h.length <= 200)) {
    return { ok: false, slug, message: `Highlights must be up to ${MAX_HIGHLIGHTS} short lines of text.` };
  }
  const images = r.images ?? [];
  if (!Array.isArray(images) || images.length === 0) return { ok: false, slug, message: "No photos listed." };
  if (images.length > MAX_IMAGES_PER_PRIZE) return { ok: false, slug, message: `At most ${MAX_IMAGES_PER_PRIZE} photos per gift (${images.length} listed).` };
  const seen = new Set<string>();
  for (const path of images) {
    const checked = checkImportPath(path, slug);
    if (!checked.ok) return { ok: false, slug, message: checked.message };
    if (seen.has(checked.number)) return { ok: false, slug, message: `Photo ${checked.number} is listed twice.` };
    seen.add(checked.number);
  }
  const description = typeof r.description === "string" ? r.description : "";
  if (description.length > MAX_TEXT) return { ok: false, slug, message: "The description is over 2,000 characters." };
  return { ok: true, item: { slug, description, highlights: highlights as string[], images: images as string[] } };
}

/** descriptions.json → its items (each checked) and the problems, by slug. */
export function parseImportManifest(json: unknown): { items: ImportItem[]; problems: { slug: string; message: string }[] } | { error: string } {
  const items = (json as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return { error: `${IMPORT_MANIFEST} needs an "items" list.` };
  if (items.length > 500) return { error: `${IMPORT_MANIFEST} lists more than 500 gifts.` };
  const out: ImportItem[] = [];
  const problems: { slug: string; message: string }[] = [];
  const slugs = new Set<string>();
  for (const raw of items) {
    const checked = checkImportItem(raw);
    if (!checked.ok) problems.push({ slug: checked.slug, message: checked.message });
    else if (slugs.has(checked.item.slug)) problems.push({ slug: checked.item.slug, message: "This gift is listed twice." });
    else {
      slugs.add(checked.item.slug);
      out.push(checked.item);
    }
  }
  return { items: out, problems };
}

/** Where an imported photo is stored in kudos-prize-images. */
export function importObjectPath(prizeId: string, seedKey: string, number: string, ext: string): string {
  return `prizes/${prizeId}/${seedKey}-${number}.${ext}`;
}

/** An imported photo's description ("JBL Go 4, photo 2"). */
export function importAlt(name: string, position: number): string {
  return `${name}, photo ${position}`.slice(0, 200);
}

/**
 * A picked file's path inside the picked folder: the browser's `webkitRelativePath` starts with
 * the folder's own name (`gift-images/jbl-go-4/01.jpg` → `jbl-go-4/01.jpg`).
 */
export function pathInFolder(relativePath: string): string {
  const parts = relativePath.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts.length > 1 ? parts.slice(1).join("/") : (parts[0] ?? "");
}

/** What a gift's import did (or, for "Check folder", would do). */
export type ImportStatus = "ready" | "added" | "skipped" | "error";
export interface ImportResult {
  slug: string;
  status: ImportStatus;
  /** The gift's name when it was found. */
  name?: string;
  photos?: number;
  message: string;
}
