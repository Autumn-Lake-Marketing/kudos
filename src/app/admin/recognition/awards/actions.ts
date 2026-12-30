"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertSuperAdmin } from "@/lib/auth/guards";
import { parseAwardForm } from "@/lib/awards/form";
import { getAdminDeps } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";
import type { ActionResult } from "../../actions";

/**
 * Admin > Recognition > Spot awards. Awards create points, so every change is for super admins and
 * owners only: each action calls assertSuperAdmin() and writes with the admin's own session, where
 * kudos_save_award() / kudos_set_award_state() check is_super_admin_user() again.
 */
const ruleMessage = (error: unknown, what: string) =>
  error instanceof PointsRuleError ? `${error.message.replace(/\.$/, "")}.` : `Couldn't ${what}: ${error instanceof Error ? error.message : String(error)}`;

export async function saveAwardAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertSuperAdmin();
  const id = formData.get("id")?.toString() || null;
  const { store } = await getAdminDeps();
  const [people, config, existing] = await Promise.all([store.listPeople(), store.getPointsConfig(), id ? store.getAward(id) : Promise.resolve(null)]);
  if (id && !existing) return { ok: false, message: "That award doesn't exist anymore." };
  const text = (name: string) => formData.get(name)?.toString() ?? "";
  const parsed = parseAwardForm(
    {
      name: text("name"),
      emoji: text("emoji"),
      description: text("description"),
      points: formData.has("points") ? text("points") : null,
      budgetCount: text("budgetCount"),
      period: text("period"),
      active: formData.get("active") === "on",
      giverIds: formData.getAll("giverIds").map(String),
    },
    { people, pointsEnabled: config.pointsEnabled, existing },
  );
  if (!parsed.ok) return parsed;
  let savedId: string;
  try {
    savedId = await store.saveAward(id, { ...parsed.input, actor: id ? undefined : admin.email });
  } catch (error) {
    return { ok: false, message: ruleMessage(error, "save") };
  }
  revalidatePath("/admin/recognition/awards");
  if (!id) redirect(`/admin/recognition/awards/${savedId}?saved=1`);
  revalidatePath(`/admin/recognition/awards/${savedId}`);
  return { ok: true, message: "Saved." };
}

/** Archive (never given again; its history stays) or reset a manual budget. */
export async function setAwardStateAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertSuperAdmin();
  const id = formData.get("id")?.toString() ?? "";
  const action = formData.get("action")?.toString();
  if (action !== "archive" && action !== "reset_budget") return { ok: false, message: "Unknown action." };
  try {
    const { store } = await getAdminDeps();
    const done = await store.setAwardState(id, action);
    revalidatePath("/admin/recognition/awards");
    revalidatePath(`/admin/recognition/awards/${id}`);
    if (action === "archive") return { ok: true, message: done.changed ? "Archived. It can't be given anymore; its history stays." : "Already archived." };
    return { ok: true, message: "Budget reset. It counts from now." };
  } catch (error) {
    return { ok: false, message: ruleMessage(error, action === "archive" ? "archive" : "reset the budget") };
  }
}
