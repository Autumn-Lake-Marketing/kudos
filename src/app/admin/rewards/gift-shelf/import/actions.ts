"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { assertSuperAdmin } from "@/lib/auth/guards";
import { getAdminDeps } from "@/lib/data";
import type { KudosStore } from "@/lib/data/store";
import type { Prize } from "@/lib/domain/types";
import { formatDescription } from "@/lib/points/description";
import { keepPhotoCap, putPhotosFirst } from "@/lib/points/gallery";
import { checkImageUpload, isPlaceholderImage, MAX_IMAGES_PER_PRIZE, MAX_UPLOAD_BYTES_PER_REQUEST } from "@/lib/points/prize-photos";
import { checkImportItem, checkImportPath, IMPORT_TYPES, importAlt, importObjectPath, isImportSlug, type ImportResult } from "@/lib/premium/photo-import";

// The gift photo import: super admins and owners only (assertSuperAdmin(), open-access staging
// counts as elsewhere). One request per gift. Writes go through the admin's own RLS-scoped store
// (admins-only policies on prize_images, prizes and the kudos-prize-images bucket), and only ever
// to a premium gift matched by its prize_sourcing.seed_key: an unknown slug is reported, never
// created, and gift cards or other rewards are never touched.

type Gift = { prize: Prize; seedKey: string };

/** The shelf as the import sees it: each key's prize id, and every prize (read once). */
async function loadShelf(store: KudosStore) {
  const [sourcing, prizes] = await Promise.all([store.listPrizeSourcing(), store.listPrizes({ includeHidden: true })]);
  return { byKey: new Map(sourcing.filter((s) => s.seedKey).map((s) => [s.seedKey!, s.prizeId])), byId: new Map(prizes.map((p) => [p.id, p])) };
}

function findGift(shelf: Awaited<ReturnType<typeof loadShelf>>, slug: string): Gift | ImportResult {
  const prizeId = shelf.byKey.get(slug);
  const prize = prizeId ? shelf.byId.get(prizeId) : undefined;
  if (!prize) return { slug, status: "error", message: "No gift on the shelf has this key, so nothing was added." };
  if (prize.type !== "premium_gift") return { slug, status: "error", name: prize.name, message: "That isn't a premium gift, so it was left alone." };
  if (prize.isArchived) return { slug, status: "error", name: prize.name, message: "That gift is archived, so it was left alone." };
  return { prize, seedKey: slug };
}

const hasStoredPhotos = (prize: Prize) => prize.images.some((i) => i.storagePath);

/** "Check folder": what an import of these gifts would do, without changing anything. */
export async function checkGiftImportAction(slugs: unknown, replace: unknown): Promise<ImportResult[]> {
  await assertSuperAdmin();
  if (!Array.isArray(slugs) || slugs.length > 500) return [];
  const { store } = await getAdminDeps();
  const shelf = await loadShelf(store);
  const out: ImportResult[] = [];
  for (const slug of slugs) {
    if (!isImportSlug(slug)) {
      out.push({ slug: String(slug).slice(0, 80), status: "error", message: "The slug may only use a-z, 0-9 and dashes." });
      continue;
    }
    const found = findGift(shelf, slug);
    if ("status" in found) out.push(found);
    else if (hasStoredPhotos(found.prize) && replace !== true) {
      out.push({ slug, status: "skipped", name: found.prize.name, message: "Already has photos (tick Replace existing photos to swap them)." });
    } else {
      out.push({ slug, status: "ready", name: found.prize.name, message: hasStoredPhotos(found.prize) ? "Its photos will be replaced." : "Ready to import." });
    }
  }
  return out;
}

/**
 * Imports one gift: its photos (`photos`, each named `NN.ext`, in gallery order) and its
 * description (`description` + `highlights` as JSON). Skipped when it already has uploaded
 * photos, unless `replace` is "1"; Replace removes that gift's old photos (rows, and their files
 * unless another prize still uses them) and nothing else.
 */
export async function importGiftPhotosAction(formData: FormData): Promise<ImportResult> {
  await assertSuperAdmin();
  const slug = formData.get("slug")?.toString() ?? "";
  const replace = formData.get("replace")?.toString() === "1";
  let highlights: unknown = [];
  try {
    highlights = JSON.parse(formData.get("highlights")?.toString() || "[]");
  } catch {
    return { slug: slug.slice(0, 80), status: "error", message: "The highlights couldn't be read." };
  }
  const files = formData.getAll("photos").filter((f): f is File => f instanceof File);
  // Each file is sent as "NN.ext"; its place in the gift's folder is "<slug>/NN.ext".
  const pathOf = (file: File) => `${slug}/${file.name}`;
  const checked = checkImportItem({ slug, description: formData.get("description")?.toString() ?? "", highlights, images: files.map(pathOf) });
  if (!checked.ok) return { slug: checked.slug, status: "error", message: checked.message };
  const item = checked.item;
  if (files.reduce((n, f) => n + f.size, 0) > MAX_UPLOAD_BYTES_PER_REQUEST) {
    return { slug, status: "error", message: "This gift's photos add up to more than 3.75 MB; make them smaller first." };
  }
  // Every file: 2 MB at most, really the type its name says.
  const photos: { file: File; number: string; ext: string; contentType: string }[] = [];
  for (const file of files) {
    const path = checkImportPath(pathOf(file), slug);
    if (!path.ok) return { slug, status: "error", message: path.message };
    const body = await checkImageUpload(file);
    if (!body.ok) return { slug, status: "error", message: `${file.name}: ${body.message}` };
    if (body.contentType !== IMPORT_TYPES[path.ext]) return { slug, status: "error", message: `${file.name}: the file isn't a .${path.ext} image.` };
    photos.push({ file, number: path.number, ext: path.ext, contentType: body.contentType });
  }

  const { store } = await getAdminDeps();
  // Just this gift's shelf entry and prize (Check folder reads the whole shelf once).
  const sourcing = (await store.listPrizeSourcing()).find((s) => s.seedKey === slug);
  const one = sourcing ? await store.getPrize(sourcing.prizeId) : null;
  const found = findGift({ byKey: new Map(sourcing ? [[slug, sourcing.prizeId]] : []), byId: new Map(one ? [[one.id, one]] : []) }, slug);
  if ("status" in found) return found;
  const { prize } = found;
  if (hasStoredPhotos(prize) && !replace) {
    return { slug, status: "skipped", name: prize.name, message: "Already has photos, so it was skipped." };
  }
  const old = replace ? prize.images : prize.images.filter(isPlaceholderImage);
  const kept = prize.images.filter((i) => !old.includes(i));
  if (kept.length + photos.length > MAX_IMAGES_PER_PRIZE) {
    return { slug, status: "error", name: prize.name, message: `It would have more than ${MAX_IMAGES_PER_PRIZE} photos; remove its other photos first.` };
  }
  let cleanup: string[] = [];
  let takenBack = 0;
  try {
    const planned = photos.map((p) => importObjectPath(prize.id, found.seedKey, p.number, p.ext));
    // A name some prize_images row still uses (this gift's old photo, or a copy's) is never
    // overwritten: that photo gets a fresh name, so only this gift's photos change.
    const inUse = await store.usedPrizeImagePaths(planned);
    const paths: string[] = [];
    for (const [n, p] of photos.entries()) {
      const path = inUse.has(planned[n]!) ? planned[n]!.replace(/(\.\w+)$/, `-${randomUUID().slice(0, 8)}$1`) : planned[n]!;
      // upsert only replaces a file no row uses (left by an earlier, unfinished run).
      await store.uploadPrizeImage(path, p.file, p.contentType, { upsert: true });
      paths.push(path);
    }
    const added = await store.addPrizeImages(
      prize.id,
      paths.map((storagePath, n) => ({ storagePath, url: null, alt: importAlt(prize.name, n + 1) })),
    );
    await store.removePrizeImages(prize.id, old.map((i) => i.id));
    // Another photo added at the same moment may push it over the cap: this import's own photos
    // past it are taken back right away (and reported), before anything else.
    takenBack = await keepPhotoCap(store, prize.id, added.map((i) => i.id));
    // The imported photos first (01 is the cover), then anything else it has. Best effort: a
    // gallery that changed meanwhile keeps its order.
    await putPhotosFirst(store, prize.id, added.map((i) => i.id));
    await store.setPrizeDescription(prize.id, formatDescription(item.description, item.highlights));
    cleanup = old.map((i) => i.storagePath).filter((p): p is string => Boolean(p) && !paths.includes(p!));
  } catch (error) {
    console.error("gift photo import failed", slug, error instanceof Error ? error.message : error);
    return { slug, status: "error", name: prize.name, message: "Couldn't finish this gift. Run the import again with Replace ticked." };
  }
  // The old files go last; one that can't be removed now is only unused space, never a failed gift.
  await store.removeUnusedPrizeImageObjects(prize.id, cleanup).catch((error: unknown) => {
    console.error("old photo files not removed", slug, error instanceof Error ? error.message : error);
  });
  for (const path of ["/admin/rewards/gift-shelf", `/admin/rewards/gift-shelf/${prize.id}`, "/admin/prizes", `/admin/prizes/${prize.id}`, "/rewards", `/rewards/${prize.id}`, "/prizes"]) revalidatePath(path);
  if (takenBack > 0) {
    return { slug, status: "error", name: prize.name, photos: photos.length - takenBack, message: `Another photo was added at the same moment, so ${takenBack} of its photos weren't kept (${MAX_IMAGES_PER_PRIZE} max). Run it again with Replace ticked (that also removes the photo added meanwhile), or remove a photo first.` };
  }
  return { slug, status: "added", name: prize.name, photos: photos.length, message: `${photos.length} photo${photos.length === 1 ? "" : "s"} and the description added.` };
}
