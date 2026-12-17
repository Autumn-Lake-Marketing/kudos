"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/app/admin/actions";
import { assertAdmin } from "@/lib/auth/guards";
import { getAdminDeps } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";

/**
 * Admin > Analytics segments (every admin, their own session: kudos_save_segment() /
 * kudos_delete_segment() check is_admin() again). A segment is a name and any of some groups;
 * people who left are left out unless "include people who left" is ticked.
 */
export async function saveSegmentAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const id = formData.get("segmentId")?.toString().trim() || null;
  const name = formData.get("name")?.toString().trim() ?? "";
  const groupIds = [...new Set(formData.getAll("groupIds").map((g) => g.toString().trim()).filter(Boolean))];
  if (!name) return { ok: false, message: "Give the segment a name." };
  if (groupIds.length === 0) return { ok: false, message: "Pick at least one group." };
  try {
    const { store } = await getAdminDeps();
    await store.saveSegment(id, { name, groupIds, includeInactive: formData.get("includeInactive") === "on", actor: admin.email });
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    console.error("save segment failed", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Sorry, the segment couldn't be saved. Please try again." };
  }
  revalidatePath("/admin");
  return { ok: true, message: id ? "Segment saved." : `Segment "${name}" added.` };
}

export async function deleteSegmentAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const id = formData.get("segmentId")?.toString().trim() ?? "";
  if (!id) return { ok: false, message: "That segment doesn't exist anymore." };
  try {
    const { store } = await getAdminDeps();
    await store.deleteSegment(id);
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    console.error("delete segment failed", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Sorry, the segment couldn't be deleted. Please try again." };
  }
  revalidatePath("/admin");
  return { ok: true, message: "Segment deleted." };
}
