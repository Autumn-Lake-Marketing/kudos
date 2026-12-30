"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionResult } from "@/app/admin/actions";
import { assertAdmin } from "@/lib/auth/guards";
import { getAdminDeps } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";
import { parseQrCodeForm } from "@/lib/qr/codes";
import { newQrToken } from "@/lib/qr/token";

const LIST = "/admin/recognition/qr-codes";

const refusal = (error: unknown): ActionResult => {
  if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
  console.error("QR code action failed", error instanceof Error ? error.name : typeof error);
  return { ok: false, message: "Couldn't save. Please try again." };
};

/**
 * Admin > Recognition > QR codes: add or edit a code (every admin; the admin's own session, the
 * database checks is_admin()). A new code gets a fresh token made here (32 random bytes).
 */
export async function saveQrCodeAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const parsed = parseQrCodeForm(formData);
  if (!parsed.ok) return parsed;
  const id = formData.get("id")?.toString() || null;
  let savedId: string;
  try {
    const { store } = await getAdminDeps();
    savedId = await store.saveQrCode(id, id ? parsed.value : { ...parsed.value, token: newQrToken(), actor: admin.email });
  } catch (error) {
    return refusal(error);
  }
  revalidatePath(LIST);
  if (!id) redirect(`${LIST}/${savedId}?saved=1`);
  revalidatePath(`${LIST}/${savedId}`);
  return { ok: true, message: "Saved." };
}

/** A new token: printed copies of the old code stop working at once. */
export async function rotateQrCodeAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const id = formData.get("id")?.toString() ?? "";
  try {
    const { store } = await getAdminDeps();
    await store.rotateQrCode(id, newQrToken());
  } catch (error) {
    return refusal(error);
  }
  revalidatePath(`${LIST}/${id}`);
  return { ok: true, message: "New code made. Download and print it again: the old one no longer works." };
}

/** Turn a code off (its page says the code isn't active) or on again. */
export async function setQrCodeActiveAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const id = formData.get("id")?.toString() ?? "";
  const active = formData.get("active") === "1";
  let changed: boolean;
  try {
    const { store } = await getAdminDeps();
    changed = (await store.setQrCodeActive(id, active)).changed;
  } catch (error) {
    return refusal(error);
  }
  revalidatePath(LIST);
  revalidatePath(`${LIST}/${id}`);
  if (!changed) return { ok: true, message: active ? "It was already on." : "It was already off." };
  return { ok: true, message: active ? "Turned on: the code works again." : "Turned off: scanning it now shows that it isn't active." };
}
