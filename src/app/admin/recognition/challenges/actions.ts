"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { canManageGiving } from "@/lib/auth/authorize";
import { assertAdmin, assertSuperAdmin } from "@/lib/auth/guards";
import { announceChallenge, refreshChallengeAnnouncement } from "@/lib/challenges/announce";
import { parseChallengeForm } from "@/lib/challenges/form";
import { appTimezone } from "@/lib/config";
import { getAdminDeps, getNotificationSlack, getPointsWriter } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";
import type { ChallengeStatus } from "@/lib/domain/types";
import type { ActionResult } from "../../actions";

/**
 * Admin > Recognition > Challenges. Every admin creates and runs challenges (assertAdmin(), the
 * admin's own session, where kudos_save_challenge() / kudos_set_challenge_status() check
 * is_admin()); points on a challenge create points, so sending them needs assertSuperAdmin() here
 * and is_super_admin_user() in the database.
 */
const ruleMessage = (error: unknown, what: string) =>
  error instanceof PointsRuleError ? `${error.message.replace(/\.$/, "")}.` : `Couldn't ${what}: ${error instanceof Error ? error.message : String(error)}`;

export async function saveChallengeAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = formData.has("points") ? await assertSuperAdmin() : await assertAdmin();
  const id = formData.get("id")?.toString() || null;
  const { store } = await getAdminDeps();
  const [groups, config] = await Promise.all([store.listGroups(), store.getPointsConfig()]);
  if (id && !(await store.getChallenge(id))) return { ok: false, message: "That challenge doesn't exist anymore." };
  const text = (name: string) => formData.get(name)?.toString() ?? "";
  const parsed = parseChallengeForm(
    {
      title: text("title"),
      description: text("description"),
      points: formData.has("points") ? text("points") : null,
      evidence: text("evidence"),
      evidencePrompt: text("evidencePrompt"),
      audience: text("audience"),
      groupIds: formData.getAll("groupIds").map(String),
      startDate: text("startDate"),
      endDate: text("endDate"),
      maxClaimsPerPerson: text("maxClaimsPerPerson"),
      announce: formData.get("announce") === "on",
      postCompletions: formData.get("postCompletions") === "on",
    },
    { groups, canSetPoints: canManageGiving(admin) && config.pointsEnabled, timeZone: appTimezone() },
  );
  if (!parsed.ok) return parsed;
  let savedId: string;
  try {
    savedId = await store.saveChallenge(id, { ...parsed.input, actor: id ? undefined : admin.email });
  } catch (error) {
    return { ok: false, message: ruleMessage(error, "save") };
  }
  revalidatePath("/admin/recognition/challenges");
  if (!id) redirect(`/admin/recognition/challenges/${savedId}?saved=1`);
  revalidatePath(`/admin/recognition/challenges/${savedId}`);
  // Already announced: the post shows the new details (dates, evidence, points) after the response.
  const slack = getNotificationSlack();
  if (slack) {
    const writer = await getPointsWriter();
    after(async () => {
      const result = await refreshChallengeAnnouncement({ store: writer, slack }, savedId);
      if (result.error) console.error("challenge announcement redraw failed", savedId, result.error);
    });
  }
  return { ok: true, message: "Saved." };
}

const STATUS_DONE: Record<Exclude<ChallengeStatus, "draft">, string> = {
  live: "It's live.",
  ended: "Ended. It doesn't take claims anymore; waiting claims can still be reviewed.",
  archived: "Archived.",
};

/** Go live (posts the announcement when it announces), end or archive (the announcement loses its button). */
export async function setChallengeStatusAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const id = formData.get("id")?.toString() ?? "";
  const status = formData.get("status")?.toString();
  if (status !== "live" && status !== "ended" && status !== "archived") return { ok: false, message: "Unknown status." };
  let changed: boolean;
  try {
    const { store } = await getAdminDeps();
    changed = (await store.setChallengeStatus(id, status)).changed;
  } catch (error) {
    return { ok: false, message: ruleMessage(error, "change it") };
  }
  revalidatePath("/admin/recognition/challenges");
  revalidatePath(`/admin/recognition/challenges/${id}`);
  if (!changed) return { ok: true, message: `Already ${status}.` };
  const slack = getNotificationSlack();
  let extra = "";
  if (slack) {
    const writer = await getPointsWriter();
    after(async () => {
      const result = status === "live" ? await announceChallenge({ store: writer, slack }, id) : await refreshChallengeAnnouncement({ store: writer, slack }, id);
      if (result.error) console.error("challenge announcement failed", id, result.error);
    });
    if (status === "live") extra = " If it announces, the post is on its way to the kudos channel.";
  } else if (status === "live") {
    extra = " Slack isn't connected, so nothing was posted.";
  }
  return { ok: true, message: `${STATUS_DONE[status]}${extra}` };
}
