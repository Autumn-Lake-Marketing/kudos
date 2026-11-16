"use server";

import { revalidatePath } from "next/cache";
import { assertAdmin } from "@/lib/auth/guards";
import { savePersonDates } from "@/lib/celebrations/admin";
import { applyCelebrationImport, planCelebrationImport } from "@/lib/celebrations/import";
import { runDailyCelebrations } from "@/lib/celebrations/run";
import { appTimezone } from "@/lib/config";
import { getAdminDeps, getPointsWriter } from "@/lib/data";
import { syncSlackUsers } from "@/lib/people/sync";
import type { JobResult } from "@/lib/recap/run";
import { runWeeklyRecap } from "@/lib/recap/run";
import { blocksToPlainText } from "@/lib/slack/mrkdwn";
import { parseIsoDate, startOfZonedDay } from "@/lib/time/zoned";

// Every action starts with assertAdmin(): the allowlist check runs server-side on each call,
// independent of what the page rendered. Writes also go through the admin's RLS-scoped session.

export type ActionResult = { ok: boolean; message: string; details?: string[]; preview?: string } | null;

const MAX_IMPORT_BYTES = 1_000_000;
const CHANNEL_ID = /^[CG][A-Z0-9]{6,}$/;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function text(formData: FormData, name: string): string {
  return formData.get(name)?.toString().trim() ?? "";
}

export async function saveValueAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const id = text(formData, "id");
  const input = {
    name: text(formData, "name"),
    emoji: text(formData, "emoji"),
    templateText: text(formData, "templateText"),
    sortOrder: Number.parseInt(text(formData, "sortOrder") || "0", 10) || 0,
    isActive: formData.get("isActive") === "on",
  };
  if (!input.name || input.name.length > 80) return { ok: false, message: "Give the value a name (up to 80 characters)." };
  if (input.emoji.length > 16) return { ok: false, message: "Use a single emoji." };
  if (input.templateText.length > 1000) return { ok: false, message: "Keep the message under 1,000 characters." };
  try {
    const { store } = await getAdminDeps();
    if (id) await store.updateTemplate(id, input);
    else await store.createTemplate(input);
  } catch (error) {
    return { ok: false, message: `Couldn't save: ${errorMessage(error)}` };
  }
  revalidatePath("/admin/values");
  return { ok: true, message: id ? "Saved." : `Added “${input.name}”.` };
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
