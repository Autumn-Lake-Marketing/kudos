"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { assertAdmin, assertSuperAdmin } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getAdminDeps, getNotificationSlack, getPointsWriter } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";
import { surveyAnswered } from "@/lib/surveys/admin";
import { runSurveys } from "@/lib/surveys/deliver";
import { parseSurveyForm, readForm } from "@/lib/surveys/form";
import type { ActionResult } from "../actions";

// Admin → Surveys. Every action starts with assertAdmin() (a reward needs assertSuperAdmin()) and
// writes through the admin's own session: kudos_save_survey() and friends check the same again
// in the database (is_admin(); is_super_admin_user() to change a reward).

function failure(error: unknown, what: string): ActionResult {
  if (error instanceof PointsRuleError) return { ok: false, message: error.message.replace(/\.?$/, ".") };
  return { ok: false, message: `Couldn't ${what}: ${error instanceof Error ? error.message : String(error)}` };
}

const field = (formData: FormData, name: string) => formData.get(name)?.toString().trim() ?? "";

/** Create (no id) or edit a survey. The reward field is only on super admins' and owners' form. */
export async function saveSurveyAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const id = field(formData, "id") || null;
  const { store } = await getAdminDeps();
  const existing = id ? await store.getSurvey(id) : null;
  if (id && !existing) return { ok: false, message: "That survey doesn't exist anymore." };
  const locked = existing ? await surveyAnswered(store, existing.id) : false;
  const parsed = parseSurveyForm(readForm(formData), { kind: existing?.kind ?? null, timeZone: appTimezone(), questionsLocked: locked });
  if (!parsed.ok) return { ok: false, message: parsed.message.replace(/\.?$/, ".") };
  // Points for finishing: super admins and owners only (regular admins never get the field, and
  // their save keeps the reward that's there).
  if (parsed.input.rewardPoints !== undefined) await assertSuperAdmin();
  let savedId: string;
  try {
    savedId = await store.saveSurvey(id, { ...parsed.input, actor: admin.email });
  } catch (error) {
    return failure(error, "save the survey");
  }
  revalidatePath("/admin/surveys");
  if (!id) redirect(`/admin/surveys/${savedId}?saved=1`);
  revalidatePath(`/admin/surveys/${savedId}`);
  return { ok: true, message: "Saved." };
}

/**
 * Launch a draft: it goes live, and the same steps as the daily cron run for it right after the
 * response (after()): its first round opens if it's due and everyone it's for gets the Slack DM.
 * Rounds and invites are written by the service role (after assertAdmin() here).
 */
export async function launchSurveyAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const id = field(formData, "id");
  if (!id) return { ok: false, message: "Missing survey." };
  const { store } = await getAdminDeps();
  try {
    const { changed } = await store.setSurveyStatus(id, "live");
    if (!changed) return { ok: true, message: "It's already live." };
  } catch (error) {
    return failure(error, "launch it");
  }
  const slack = getNotificationSlack();
  if (slack) {
    const writer = await getPointsWriter();
    after(async () => {
      try {
        const result = await runSurveys({ store: writer, slack }, { now: new Date(), timeZone: appTimezone(), surveyId: id });
        if (result.errors.length > 0) console.error("survey launch errors", result.errors);
      } catch (error) {
        console.error("survey launch failed", id, error instanceof Error ? error.name : typeof error);
      }
      revalidatePath(`/admin/surveys/${id}`);
    });
  }
  revalidatePath("/admin/surveys");
  revalidatePath(`/admin/surveys/${id}`);
  return {
    ok: true,
    message: slack ? "Launched. It's being sent now (reload in a moment to see the round)." : "Launched. Slack isn't connected here, so it goes out with the next daily run.",
  };
}

/** Archive: no more rounds, and any open round closes now. */
export async function archiveSurveyAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const id = field(formData, "id");
  if (!id) return { ok: false, message: "Missing survey." };
  const { store } = await getAdminDeps();
  try {
    const { changed } = await store.setSurveyStatus(id, "archived");
    if (!changed) return { ok: true, message: "It's already archived." };
  } catch (error) {
    return failure(error, "archive it");
  }
  revalidatePath("/admin/surveys");
  revalidatePath(`/admin/surveys/${id}`);
  return { ok: true, message: "Archived." };
}

/** Close one round now (nobody can answer it after this). */
export async function closeSurveyRoundAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const roundId = field(formData, "roundId");
  const surveyId = field(formData, "surveyId");
  if (!roundId) return { ok: false, message: "Missing round." };
  const { store } = await getAdminDeps();
  let closed: boolean;
  try {
    closed = await store.closeSurveyRound(roundId);
  } catch (error) {
    return failure(error, "close it");
  }
  revalidatePath("/admin/surveys");
  if (surveyId) revalidatePath(`/admin/surveys/${surveyId}`);
  return { ok: true, message: closed ? "Closed." : "It was already closed." };
}
