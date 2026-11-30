"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/app/admin/actions";
import { isCountedPerson } from "@/lib/awards/rules";
import { getSessionUser } from "@/lib/auth/session";
import { parseBirthdayForm } from "@/lib/celebrations/member";
import { birthdayLabel } from "@/lib/celebrations/prefs";
import { getUserStore, ownCelebrations } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";

/**
 * A teammate's own celebration settings. Who it is always comes from the sign-in (matched to their
 * person row on the server), never from the form; the database checks it again (their own row
 * only). A birthday is a month and a day; there's no field for a year.
 */
async function me(): Promise<{ ok: true; personId: string } | { ok: false; message: string }> {
  const user = await getSessionUser();
  if (!user?.email || !user.emailVerified || user.signInMethod === "other") return { ok: false, message: "Please sign in first." };
  const person = await (await getUserStore()).getPersonByEmail(user.email);
  if (!person || !isCountedPerson(person)) return { ok: false, message: "We couldn't match your sign-in to a teammate in the directory." };
  return { ok: true, personId: person.id };
}

async function run(work: () => Promise<void>, failed: string): Promise<ActionResult | null> {
  try {
    await work();
    return null;
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    console.error(failed, error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Sorry, that couldn't be saved. Please try again." };
  }
}

export async function saveMyBirthdayAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const who = await me();
  if (!who.ok) return who;
  const parsed = parseBirthdayForm(formData.get("month")?.toString() ?? "", formData.get("day")?.toString() ?? "");
  if (!parsed.ok) return parsed;
  const own = await ownCelebrations(who.personId);
  const failed = await run(() => own.setBirthday(parsed.month, parsed.day), "save own birthday failed");
  if (failed) return failed;
  revalidatePath("/me/celebrations");
  return { ok: true, message: `Saved: ${birthdayLabel(parsed)}.` };
}

export async function clearMyBirthdayAction(_prev: ActionResult): Promise<ActionResult> {
  const who = await me();
  if (!who.ok) return who;
  const own = await ownCelebrations(who.personId);
  const failed = await run(() => own.clearBirthday(), "clear own birthday failed");
  if (failed) return failed;
  revalidatePath("/me/celebrations");
  return { ok: true, message: "Your birthday was removed." };
}

export async function saveMyCelebrationPrefsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const who = await me();
  if (!who.ok) return who;
  const patch = { birthdayPost: formData.get("birthdayPost") === "on", anniversaryPost: formData.get("anniversaryPost") === "on" };
  const own = await ownCelebrations(who.personId);
  const failed = await run(() => own.setPrefs(patch), "save own celebration settings failed");
  if (failed) return failed;
  revalidatePath("/me/celebrations");
  return { ok: true, message: "Saved." };
}
