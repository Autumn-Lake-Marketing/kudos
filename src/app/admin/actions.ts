"use server";

import { revalidatePath } from "next/cache";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import { assertAdmin, assertSuperAdmin } from "@/lib/auth/guards";
import { savePersonDates } from "@/lib/celebrations/admin";
import { applyCelebrationImport, planCelebrationImport } from "@/lib/celebrations/import";
import { runDailyCelebrations } from "@/lib/celebrations/run";
import { runKudosReminder } from "@/lib/reminders/run";
import { checkTemplateForm, templateSaveError } from "@/lib/kudos/templates";
import { appTimezone } from "@/lib/config";
import { getAdminDeps, getPointsWriter } from "@/lib/data";
import type { KudosRole } from "@/lib/domain/types";
import { syncSlackUsers } from "@/lib/people/sync";
import { isKudosRole, isSuperAdmin, leavesNoSuperAdmin } from "@/lib/points/giving";
import type { JobResult } from "@/lib/recap/run";
import { runWeeklyRecap } from "@/lib/recap/run";
import { blocksToPlainText } from "@/lib/slack/mrkdwn";
import { parseIsoDate, startOfZonedDay } from "@/lib/time/zoned";
import { MAX_MIN_RESPONSES, MIN_RESPONSES_FLOOR } from "@/lib/surveys/rules";

// Every action starts with assertAdmin() (or assertSuperAdmin() for roles): the check runs
// server-side on each call, independent of what the page rendered. Writes also go through the
// admin's RLS-scoped session.

export type ActionResult = { ok: boolean; message: string; details?: string[]; preview?: string } | null;

const MAX_IMPORT_BYTES = 1_000_000;
const CHANNEL_ID = /^[CG][A-Z0-9]{6,}$/;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function text(formData: FormData, name: string): string {
  return formData.get(name)?.toString().trim() ?? "";
}

/** Add or edit a message template (Admin > Message templates). */
export async function saveTemplateAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const id = text(formData, "id");
  const checked = checkTemplateForm({
    name: text(formData, "name"),
    emoji: text(formData, "emoji"),
    templateText: formData.get("templateText")?.toString() ?? "",
    sortOrder: text(formData, "sortOrder"),
    isActive: formData.get("isActive") === "on",
  });
  if (!checked.ok) return { ok: false, message: checked.message };
  try {
    const { store } = await getAdminDeps();
    if (id) await store.updateTemplate(id, checked.input);
    else await store.createTemplate(checked.input);
  } catch (error) {
    return { ok: false, message: templateSaveError(error, checked.input.name) };
  }
  revalidatePath("/admin/templates");
  return { ok: true, message: id ? "Saved." : `Added “${checked.input.name}”.` };
}

/** Delete a message template. Kudos sent from it stay (they lose the link). */
export async function deleteTemplateAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const id = text(formData, "id");
  if (!id) return { ok: false, message: "Missing template." };
  try {
    const { store } = await getAdminDeps();
    await store.deleteTemplate(id);
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
  revalidatePath("/admin/templates");
  return { ok: true, message: "Deleted." };
}

export async function savePersonDatesAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const personId = text(formData, "personId");
  if (!personId) return { ok: false, message: "Missing person." };
  try {
    const { store } = await getAdminDeps();
    const result = await savePersonDates(store, personId, {
      birthday: text(formData, "birthday"),
      workStartDate: text(formData, "workStartDate"),
    });
    if (!result.ok) return { ok: false, message: result.error };
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidatePath("/admin/people");
  return { ok: true, message: "Saved." };
}

/**
 * Sets someone's role (Admin > People): Member, Admin or Super admin. Super admins and owners
 * only (assertSuperAdmin(); the database's policies say the same). `role` is the state to set, so
 * sending the same form twice changes nothing more. Only an active teammate (not a guest or a bot)
 * can be given admin or super admin; anyone can be made a member, yourself included (you keep
 * admin only if your email is on the allowlist). The last super admin can't be changed while
 * there's no owner (leavesNoSuperAdmin(); owners always exist today).
 */
export async function setRoleAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertSuperAdmin();
  const personId = text(formData, "personId");
  if (!personId) return { ok: false, message: "Missing person." };
  const role = text(formData, "role");
  if (!isKudosRole(role)) return { ok: false, message: "Choose a role: Member, Admin or Super admin." };
  let name = "them";
  let hasEmail = true;
  let before: KudosRole = "member";
  try {
    const { store } = await getAdminDeps();
    const person = await store.getPerson(personId);
    if (!person) return { ok: false, message: "That person isn't in the directory anymore." };
    name = person.realName ?? person.displayName;
    hasEmail = Boolean(person.email);
    if (role !== "member" && (!person.isActive || person.isGuest || person.isBot)) {
      return { ok: false, message: `${name} isn't an active teammate (guests, bots and people who left can only be members).` };
    }
    before = (await store.getPersonGiving(personId))?.role ?? "member";
    if (before === role) return { ok: true, message: `${name} is already ${role === "member" ? "a member" : role === "admin" ? "an admin" : "a super admin"}.` };
    if (before === "super_admin" && ADMIN_EMAILS.length === 0) {
      const supers = (await store.listPersonGiving()).filter((g) => g.role === "super_admin");
      const people = await Promise.all(supers.map((g) => store.getPerson(g.personId)));
      const superAdminIds = supers.filter((g, i) => isSuperAdmin(people[i], g)).map((g) => g.personId);
      if (leavesNoSuperAdmin({ ownerCount: ADMIN_EMAILS.length, superAdminIds, personId, role })) {
        return { ok: false, message: `${name} is the last super admin. Make someone else a super admin first.` };
      }
    }
    await store.setRole(personId, role);
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidatePath("/admin/people");
  revalidatePath("/admin/points");
  revalidatePath("/admin/settings");
  revalidatePath("/", "layout");
  // Admin access matches their email to their Google sign-in.
  const noAdmin = " They have no email in the directory, so no admin access.";
  if (role === "super_admin") {
    return { ok: true, message: hasEmail ? `${name} is now a super admin: unlimited points to give, and admin access.` : `${name} is now a super admin: unlimited points to give.${noAdmin}` };
  }
  if (role === "admin") {
    return { ok: true, message: hasEmail ? `${name} is now an admin: Kudos admin, and points within their limit.` : `${name} is now an admin: points within their limit.${noAdmin}` };
  }
  return { ok: true, message: before === "super_admin" ? `${name} is no longer a super admin (now a member).` : `${name} is now a member.` };
}

export async function importCelebrationsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choose a CSV file to import." };
  if (file.size > MAX_IMPORT_BYTES) return { ok: false, message: "That file is over 1 MB. Split it into smaller files." };
  try {
    const { store } = await getAdminDeps();
    const plan = planCelebrationImport(await file.text(), await store.listPeople());
    try {
      await applyCelebrationImport(store, plan);
    } catch (error) {
      // One statement: a failure saves none of the rows, so it's safe to fix and import again.
      return { ok: false, message: `Nothing was imported (${errorMessage(error)}). Fix the file and import it again.` };
    }
    revalidatePath("/admin/people");
    const details = plan.errors.map((e) => `Line ${e.line}: ${e.message}${e.raw ? `  (${e.raw})` : ""}`);
    return {
      ok: plan.errors.length === 0,
      message: `Imported ${plan.rowsOk} of ${plan.rowsRead} rows.${plan.errors.length ? ` ${plan.errors.length} rows need fixing:` : ""}`,
      details,
    };
  } catch (error) {
    return { ok: false, message: `Import failed: ${errorMessage(error)}` };
  }
}

export async function syncSlackUsersAction(_prev: ActionResult, _formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  try {
    // Profiles are saved by the service-role upsert_person_from_slack() (after assertAdmin()).
    const deps = await getAdminDeps();
    const summary = await syncSlackUsers({ store: await getPointsWriter(), slack: deps.slack });
    revalidatePath("/admin/people");
    return {
      ok: true,
      message: `Slack sync done: ${summary.added} added, ${summary.updated} updated (${summary.deactivated} deactivated), ${summary.skippedBots} bots and ${summary.skippedGuests} guests or other organizations skipped.`,
    };
  } catch (error) {
    return { ok: false, message: `Slack sync failed: ${errorMessage(error)}` };
  }
}

export async function saveSettingsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const kudosChannelId = text(formData, "kudosChannelId");
  const celebrationsChannelId = text(formData, "celebrationsChannelId");
  for (const id of [kudosChannelId, celebrationsChannelId]) {
    if (id && !CHANNEL_ID.test(id)) return { ok: false, message: `“${id}” doesn't look like a Slack channel ID (e.g. C0123456789).` };
  }
  try {
    const { store } = await getAdminDeps();
    await store.updateSettings({
      kudosChannelId: kudosChannelId || null,
      celebrationsChannelId: celebrationsChannelId || null,
      weeklyRecapEnabled: formData.get("weeklyRecapEnabled") === "on",
      celebrationsEnabled: formData.get("celebrationsEnabled") === "on",
    });
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidatePath("/admin/settings");
  return { ok: true, message: "Settings saved." };
}

/**
 * Admin → Settings → Surveys (any admin): on / off, the anonymity threshold (3 or more; the
 * database refuses less) and the channel for survey posts (empty = the kudos channel).
 */
export async function saveSurveySettingsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const channel = text(formData, "surveysChannelId");
  if (channel && !CHANNEL_ID.test(channel)) return { ok: false, message: `“${channel}” doesn't look like a Slack channel ID (e.g. C0123456789).` };
  const raw = text(formData, "surveyMinResponses");
  const min = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(min) || min < MIN_RESPONSES_FLOOR || min > MAX_MIN_RESPONSES) {
    return { ok: false, message: `Anonymous results need at least ${MIN_RESPONSES_FLOOR} answers (up to ${MAX_MIN_RESPONSES.toLocaleString("en-US")}).` };
  }
  try {
    const { store } = await getAdminDeps();
    await store.updateSettings({ surveysEnabled: formData.get("surveysEnabled") === "on", surveyMinResponses: min, surveysChannelId: channel || null });
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidatePath("/admin/settings");
  revalidatePath("/admin/surveys");
  return { ok: true, message: "Survey settings saved." };
}

/** "Pretend today is" (test mode time machine): midday on that local date, or now. */
function asOf(formData: FormData, timeZone: string): Date | { error: string } {
  const raw = text(formData, "asOf");
  if (!raw) return new Date();
  const date = parseIsoDate(raw);
  if (!date) return { error: `“${raw}” isn't a valid date.` };
  return new Date(startOfZonedDay(date, timeZone).getTime() + 12 * 3_600_000);
}

async function jobResult(result: JobResult): Promise<ActionResult> {
  if (result.status !== "posted") return { ok: true, message: `Nothing posted: ${result.detail}` };
  const { store } = await getAdminDeps();
  const people = await store.listPeople();
  const bySlack = new Map(people.filter((p) => p.slackUserId).map((p) => [p.slackUserId!, p]));
  return {
    ok: true,
    message: `${result.detail} (channel ${result.channel})`,
    preview: blocksToPlainText(result.message.blocks, bySlack),
  };
}

export async function runRecapAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const timeZone = appTimezone();
  const now = asOf(formData, timeZone);
  if ("error" in now) return { ok: false, message: now.error };
  try {
    return await jobResult(await runWeeklyRecap(await getAdminDeps(), { now, timeZone, force: true }));
  } catch (error) {
    return { ok: false, message: `Recap failed: ${errorMessage(error)}` };
  }
}

/** "Send reminder now" (test mode): the weekly reminder post whatever the day; no marker, no DMs. */
export async function runReminderAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const timeZone = appTimezone();
  const now = asOf(formData, timeZone);
  if ("error" in now) return { ok: false, message: now.error };
  try {
    return await jobResult(await runKudosReminder(await getAdminDeps(), { now, timeZone, force: true }));
  } catch (error) {
    return { ok: false, message: `Reminder failed: ${errorMessage(error)}` };
  }
}

export async function runCelebrationsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const timeZone = appTimezone();
  const now = asOf(formData, timeZone);
  if ("error" in now) return { ok: false, message: now.error };
  try {
    return await jobResult(await runDailyCelebrations(await getAdminDeps(), { now, timeZone, force: true }));
  } catch (error) {
    return { ok: false, message: `Celebrations failed: ${errorMessage(error)}` };
  }
}
