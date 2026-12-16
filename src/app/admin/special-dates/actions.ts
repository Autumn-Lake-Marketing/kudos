"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/app/admin/actions";
import { assertAdmin } from "@/lib/auth/guards";
import { getCoachStore } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";
import { builtinDate, checkSpecialDate, isBuiltinKey, type SpecialDateInput } from "@/lib/dates/special";

/**
 * Admin > Recognition > Special dates (admins and super admins): add, change or delete a custom
 * date, and hide or show a built-in one. assertAdmin() first, then the service role (the table has
 * no write grant for sessions); the table checks the date again.
 */

const UUID = /^[0-9a-f-]{36}$/i;

function parseForm(formData: FormData): { ok: true; value: SpecialDateInput } | { ok: false; message: string } {
  const text = (name: string) => formData.get(name)?.toString() ?? "";
  const recurringYearly = formData.get("recurringYearly") === "on";
  const yearText = text("year").trim();
  const input: SpecialDateInput = {
    name: text("name"),
    month: Number(text("month")),
    day: Number(text("day")),
    recurringYearly,
    year: recurringYearly ? null : yearText ? Number(yearText) : null,
    note: text("note").trim() || null,
  };
  const problem = checkSpecialDate(input);
  return problem ? { ok: false, message: `${problem}.` } : { ok: true, value: input };
}

export async function saveSpecialDateAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const id = formData.get("id")?.toString() || null;
  if (id && !UUID.test(id)) return { ok: false, message: "That date doesn't exist anymore." };
  const parsed = parseForm(formData);
  if (!parsed.ok) return parsed;
  try {
    await getCoachStore().saveSpecialDate(id, { ...parsed.value, actor: admin.email });
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    console.error("special date not saved", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Couldn't save the date. Please try again." };
  }
  revalidatePath("/admin/special-dates");
  return { ok: true, message: id ? "Saved." : `Added “${parsed.value.name.trim()}”.` };
}

export async function deleteSpecialDateAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const id = formData.get("id")?.toString() ?? "";
  if (!UUID.test(id)) return { ok: false, message: "That date doesn't exist anymore." };
  try {
    await getCoachStore().deleteSpecialDate(id);
  } catch (error) {
    console.error("special date not deleted", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Couldn't delete the date. Please try again." };
  }
  revalidatePath("/admin/special-dates");
  return { ok: true, message: "Deleted." };
}

/** Hide (hidden=on) or show a built-in date: the bot and the upcoming list leave hidden ones out. */
export async function setBuiltinHiddenAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const key = formData.get("key")?.toString();
  if (!isBuiltinKey(key)) return { ok: false, message: "That isn't a built-in date." };
  const hidden = formData.get("hidden") === "on";
  try {
    await getCoachStore().setBuiltinDateHidden({ key, name: builtinDate(key).name, hidden, actor: admin.email });
  } catch (error) {
    console.error("built-in date not changed", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Couldn't change it. Please try again." };
  }
  revalidatePath("/admin/special-dates");
  return { ok: true, message: hidden ? `${builtinDate(key).name} is hidden.` : `${builtinDate(key).name} is shown again.` };
}
