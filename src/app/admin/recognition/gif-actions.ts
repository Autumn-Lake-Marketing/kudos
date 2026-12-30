"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { assertAdmin } from "@/lib/auth/guards";
import { getAdminDeps } from "@/lib/data";
import { MAX_ANNOUNCEMENT_GIFS, MAX_CURATED_GIFS, type GifOwner } from "@/lib/data/store";
import type { AnnouncementKind } from "@/lib/domain/types";
import { isAttachableGifUrl } from "@/lib/gifs/hosts";
import { ANNOUNCEMENT_KINDS } from "@/lib/gifs/settings";
import { ALLOWED_IMAGE_TYPES } from "@/lib/points/prize-form";
import { checkImageUpload, cleanAlt, movedImageOrder } from "@/lib/points/prize-photos";
import type { ActionResult } from "../actions";

// Curated GIFs (a kudos type's, or the pool for Kudos's own posts) and the GIF switches. Every
// admin (assertAdmin()); writes go through the admin's own RLS-scoped store (admins-only policies
// on kudos_type_gifs, kudos_announcement_gifs, kudos_gif_settings and the kudos-type-images bucket).

const text = (formData: FormData, name: string) => formData.get(name)?.toString().trim() ?? "";
const ID = /^[A-Za-z0-9-]{1,64}$/;

/** Whose GIFs a form is about: `owner` = "announcement", or a kudos type's id. */
function ownerOf(formData: FormData): GifOwner | null {
  const owner = text(formData, "owner");
  if (owner === "announcement") return { kind: "announcement" };
  return ID.test(owner) ? { kind: "type", typeId: owner } : null;
}

function revalidateGifs(owner: GifOwner) {
  if (owner.kind === "announcement") revalidatePath("/admin/settings");
  else {
    revalidatePath("/admin/recognition/kudos-types");
    revalidatePath(`/admin/recognition/kudos-types/${owner.typeId}`);
  }
}

function failure(error: unknown, what: string): ActionResult {
  const message = error instanceof Error ? error.message : String(error);
  if (/up to \d+ GIFs/.test(message)) return { ok: false, message: message.replace(/^.*?(A kudos type|The announcement GIFs)/, "$1") };
  console.error(`${what} failed`, error instanceof Error ? error.name : typeof error);
  return { ok: false, message: `Couldn't ${what}. Try again.` };
}

/** One GIF: an upload (GIF, WebP, PNG or JPEG up to 2 MB, checked from its bytes) or, instead, a .gif URL on a GIF service's media host. */
export async function addCuratedGifAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const owner = ownerOf(formData);
  if (!owner) return { ok: false, message: "That kudos type doesn't exist anymore." };
  const file = formData.get("gif");
  const upload = file instanceof File && file.size > 0 ? file : null;
  const url = text(formData, "url");
  if (!upload && !url) return { ok: false, message: "Pick a GIF to upload, or paste a GIF link." };
  if (upload && url) return { ok: false, message: "Upload a file or paste a link, not both." };
  if (url && !isAttachableGifUrl(url)) return { ok: false, message: "Use an https link to a .gif on GIPHY or KLIPY, or upload the file." };
  let contentType: string | null = null;
  if (upload) {
    const checked = await checkImageUpload(upload);
    if (!checked.ok) return { ok: false, message: checked.message.replace("Each image", "The GIF").replace("Images", "GIFs") };
    contentType = checked.contentType;
  }
  try {
    const { store } = await getAdminDeps();
    if (owner.kind === "type" && !(await store.getKudosType(owner.typeId))) return { ok: false, message: "That kudos type doesn't exist anymore." };
    const have = (await store.listCuratedGifs(owner, { includeInactive: true })).length;
    const max = owner.kind === "type" ? MAX_CURATED_GIFS : MAX_ANNOUNCEMENT_GIFS;
    if (have >= max) return { ok: false, message: `There are already ${max} GIFs here. Remove one first.` };
    let imagePath: string | null = null;
    if (upload && contentType) {
      imagePath = `gifs/${randomUUID()}.${ALLOWED_IMAGE_TYPES[contentType]}`;
      await store.uploadKudosTypeImage(imagePath, upload, contentType);
    }
    await store.addCuratedGif(owner, { imagePath, imageUrl: imagePath ? null : url, alt: cleanAlt(text(formData, "alt")), actor: admin.email });
  } catch (error) {
    return failure(error, "add the GIF");
  }
  revalidateGifs(owner);
  return { ok: true, message: "GIF added." };
}

/** A GIF's alt text and on / off. */
export async function updateCuratedGifAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const owner = ownerOf(formData);
  const id = text(formData, "id");
  if (!owner || !ID.test(id)) return { ok: false, message: "That GIF isn't there anymore." };
  try {
    const { store } = await getAdminDeps();
    await store.updateCuratedGif(owner, id, { alt: cleanAlt(text(formData, "alt")), isActive: formData.get("isActive") === "on" });
  } catch (error) {
    return failure(error, "save the GIF");
  }
  revalidateGifs(owner);
  return { ok: true, message: "Saved." };
}

/** Removes a GIF from the list (its file stays, so kudos already posted with it keep it). */
export async function removeCuratedGifAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const owner = ownerOf(formData);
  const id = text(formData, "id");
  if (!owner || !ID.test(id)) return { ok: false, message: "That GIF isn't there anymore." };
  try {
    const { store } = await getAdminDeps();
    await store.removeCuratedGif(owner, id);
  } catch (error) {
    return failure(error, "remove the GIF");
  }
  revalidateGifs(owner);
  return { ok: true, message: "Removed." };
}

/** Move up / Move down (the whole order is saved, exactly this list's GIFs). */
export async function moveCuratedGifAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const owner = ownerOf(formData);
  const id = text(formData, "id");
  const move = text(formData, "move");
  if (!owner || !ID.test(id) || (move !== "up" && move !== "down")) return { ok: false, message: "That GIF isn't there anymore." };
  try {
    const { store } = await getAdminDeps();
    const ids = (await store.listCuratedGifs(owner, { includeInactive: true })).map((g) => g.id);
    const order = movedImageOrder(ids, id, move);
    if (!order) return { ok: false, message: "That GIF isn't there anymore." };
    await store.reorderCuratedGifs(owner, order);
  } catch (error) {
    return failure(error, "move the GIF");
  }
  revalidateGifs(owner);
  return { ok: true, message: "Moved." };
}

/** Admin → Settings → GIFs: the form's GIFs on / off, Match my message, and each bot post type's switch. */
export async function saveGifSettingsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const announce = Object.fromEntries(ANNOUNCEMENT_KINDS.map((k) => [k, formData.get(`announce_${k}`) === "on"])) as Record<AnnouncementKind, boolean>;
  try {
    const { store } = await getAdminDeps();
    await store.saveGifSettings({ gifsEnabled: formData.get("gifsEnabled") === "on", matchMessage: formData.get("matchMessage") === "on", announce });
  } catch (error) {
    return failure(error, "save the GIF settings");
  }
  revalidatePath("/admin/settings");
  return { ok: true, message: "Saved." };
}
