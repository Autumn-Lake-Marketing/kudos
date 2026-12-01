"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/app/admin/actions";
import { canManageGiving } from "@/lib/auth/authorize";
import { assertAdmin } from "@/lib/auth/guards";
import { parseCelebrationPoints } from "@/lib/celebrations/rewards";
import { getAdminDeps } from "@/lib/data";
import type { Settings } from "@/lib/domain/types";
import { parseWeekday } from "@/lib/reminders/schedule";

const CHANNEL_ID = /^[CG][A-Z0-9]{6,}$/;
const text = (formData: FormData, name: string) => formData.get(name)?.toString().trim() ?? "";
const errorName = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Admin > Recognition > Celebrations: on / off, the channel, the DM on someone's day and how many
 * days the upcoming list shows (every admin, their own session). Celebration points create points,
 * so only owners and super admins send or change them (canManageGiving(); the database's
 * kudos_settings_celebration_points_guard checks again), and only while points are on.
 */
export async function saveCelebrationSettingsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const channel = text(formData, "celebrationsChannelId");
  if (channel && !CHANNEL_ID.test(channel)) return { ok: false, message: `“${channel}” doesn't look like a Slack channel ID (e.g. C0123456789).` };
  const daysText = text(formData, "celebrationUpcomingDays");
  const days = /^\d{1,2}$/.test(daysText) ? Number(daysText) : NaN;
  if (!(days >= 1 && days <= 30)) return { ok: false, message: "Show from 1 to 30 days of upcoming celebrations." };
  const patch: Partial<Settings> = {
    celebrationsEnabled: formData.get("celebrationsEnabled") === "on",
    celebrationsChannelId: channel || null,
    celebrationDmEnabled: formData.get("celebrationDmEnabled") === "on",
    celebrationUpcomingDays: days,
  };
  const sentPoints = formData.has("birthdayPoints") || formData.has("anniversaryPoints");
  try {
    const { store } = await getAdminDeps();
    const settings = await store.getSettings();
    if (sentPoints) {
      if (!canManageGiving(admin)) return { ok: false, message: "Only super admins can change celebration points." };
      if (settings.pointsEnabled) {
        const birthday = parseCelebrationPoints(text(formData, "birthdayPoints"), "Birthday points");
        if (!birthday.ok) return { ok: false, message: birthday.error };
        const anniversary = parseCelebrationPoints(text(formData, "anniversaryPoints"), "Work anniversary points");
        if (!anniversary.ok) return { ok: false, message: anniversary.error };
        patch.birthdayPoints = birthday.value;
        patch.anniversaryPoints = anniversary.value;
      }
    }
    await store.updateSettings(patch);
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorName(error)}` };
  }
  revalidatePath("/admin/recognition/celebrations");
  revalidatePath("/admin/settings");
  return { ok: true, message: "Celebration settings saved." };
}

/**
 * The weekly recognition reminder (every admin, their own session): on / off, the weekday (in
 * KUDOS_TIMEZONE), the channel (empty = the kudos channel), the DMs to people who gave no kudos
 * this week, and the coming week's celebrations in the post. A weekday changed mid-week never
 * sends a second reminder that week (the week's marker).
 */
export async function saveReminderSettingsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const weekday = parseWeekday(text(formData, "kudosReminderWeekday"));
  if (weekday === null) return { ok: false, message: "Pick a day of the week." };
  const channel = text(formData, "kudosReminderChannelId");
  if (channel && !CHANNEL_ID.test(channel)) return { ok: false, message: `“${channel}” doesn't look like a Slack channel ID (e.g. C0123456789).` };
  try {
    const { store } = await getAdminDeps();
    await store.updateSettings({
      kudosReminderEnabled: formData.get("kudosReminderEnabled") === "on",
      kudosReminderWeekday: weekday,
      kudosReminderChannelId: channel || null,
      kudosReminderDmEnabled: formData.get("kudosReminderDmEnabled") === "on",
      kudosReminderIncludeUpcoming: formData.get("kudosReminderIncludeUpcoming") === "on",
    });
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorName(error)}` };
  }
  revalidatePath("/admin/recognition/celebrations");
  return { ok: true, message: "Reminder settings saved." };
}
