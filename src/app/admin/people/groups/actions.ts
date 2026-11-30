"use server";

import { revalidatePath } from "next/cache";
import { assertAdmin } from "@/lib/auth/guards";
import { getAdminDeps } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";
import { parseGroupForm } from "@/lib/groups/form";
import type { ActionResult } from "../../actions";

/**
 * Admin > People > Groups: add or edit a group (admins; the admin's own session, so the database's
 * is_admin() checks it again through kudos_save_group()).
 */
export async function saveGroupAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const id = formData.get("id")?.toString() || null;
  const { store } = await getAdminDeps();
  const parsed = parseGroupForm(
    { name: formData.get("name")?.toString() ?? "", memberIds: formData.getAll("memberIds").map(String) },
    await store.listPeople(),
  );
  if (!parsed.ok) return parsed;
  try {
    await store.saveGroup(id, { ...parsed.input, actor: id ? undefined : admin.email });
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    return { ok: false, message: `Couldn't save: ${error instanceof Error ? error.message : String(error)}` };
  }
  revalidatePath("/admin/people/groups");
  const count = parsed.input.memberIds?.length ?? 0;
  return { ok: true, message: id ? "Saved." : `Added “${parsed.input.name}” with ${count} ${count === 1 ? "person" : "people"}.` };
}

/** Deletes a group no challenge is aimed at (the database names the challenge otherwise). */
export async function deleteGroupAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const id = formData.get("id")?.toString() ?? "";
  if (!id) return { ok: false, message: "That group doesn't exist anymore." };
  try {
    const { store } = await getAdminDeps();
    await store.deleteGroup(id);
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    return { ok: false, message: `Couldn't delete: ${error instanceof Error ? error.message : String(error)}` };
  }
  revalidatePath("/admin/people/groups");
  return { ok: true, message: "Deleted." };
}
