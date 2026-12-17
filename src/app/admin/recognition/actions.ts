"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertAdmin } from "@/lib/auth/guards";
import { getAdminDeps } from "@/lib/data";
import { parseKudosTypeForm } from "@/lib/kudos/types";
import { ALLOWED_IMAGE_TYPES, checkImageFile } from "@/lib/points/prize-form";
import type { ActionResult } from "../actions";

/**
 * Admin > Recognition > Kudos types: create or edit a type with its messages, emoji and GIF words
 * (one save: kudos_save_type()), and its card image (admins; the admin's own RLS-scoped store).
 */
export async function saveKudosTypeAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const parsed = parseKudosTypeForm(
    (name) => formData.get(name)?.toString() ?? "",
    (name) => formData.getAll(name).map((v) => v.toString()),
  );
  if (!parsed.ok) return parsed;
  const id = formData.get("id")?.toString() || null;
  const file = formData.get("image");
  const upload = file instanceof File && file.size > 0 ? file : null;
  if (upload) {
    const problem = checkImageFile(upload);
    if (problem) return { ok: false, message: problem.replace("Each image", "The image") };
  }
  let savedId: string;
  try {
    const { store } = await getAdminDeps();
    if (id && !(await store.getKudosType(id))) return { ok: false, message: "That kudos type doesn't exist anymore." };
    if (!id && !upload) return { ok: false, message: "Add a square image for the card." };
    let image: { path: string | null; url: string | null } | undefined;
    if (upload) {
      const path = `types/${randomUUID()}.${ALLOWED_IMAGE_TYPES[upload.type]}`;
      await store.uploadKudosTypeImage(path, upload, upload.type);
      image = { path, url: null };
    }
    const saved = await store.saveKudosType(id, { ...parsed.input, image, actor: admin.email });
    savedId = saved.id;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/kudos_types_title_idx|duplicate key/.test(message)) return { ok: false, message: "There's already a kudos type with that title." };
    return { ok: false, message: `Couldn't save: ${message}` };
  }
  revalidatePath("/admin/recognition/kudos-types");
  if (!id) redirect(`/admin/recognition/kudos-types/${savedId}?saved=1`);
  revalidatePath(`/admin/recognition/kudos-types/${savedId}`);
  return { ok: true, message: "Saved." };
}
