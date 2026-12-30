"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/app/admin/actions";
import { assertAdmin } from "@/lib/auth/guards";
import { getAdminDeps } from "@/lib/data";
import { parseBrandForm } from "@/lib/qr/brand";
import { checkLogo, isLogoPath, logoPath } from "@/lib/qr/logo";

/**
 * Admin > Settings > Branding (every admin): the brand's name and colours, and the logo. The logo
 * is checked by its bytes (PNG, JPEG or WebP, up to 1 MB; never SVG) and uploaded to the private
 * kudos-branding bucket with the admin's own session (Storage RLS: admins only), under a new name;
 * the old file is removed once the settings point at the new one.
 */
export async function saveBrandingAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const parsed = parseBrandForm({
    name: formData.get("brandName")?.toString() ?? "",
    primary: formData.get("brandPrimary")?.toString() ?? "",
    accent: formData.get("brandAccent")?.toString() ?? "",
  });
  if (!parsed.ok) return parsed;
  const file = formData.get("logo");
  const upload = file instanceof File && file.size > 0 ? file : null;
  const removeLogo = formData.get("removeLogo") === "on";
  let bytes: Uint8Array | null = null;
  let checked: ReturnType<typeof checkLogo> | null = null;
  if (upload) {
    bytes = new Uint8Array(await upload.arrayBuffer());
    checked = checkLogo(bytes);
    if (!checked.ok) return checked;
  }
  const { store } = await getAdminDeps();
  const before = (await store.getSettings()).brandLogoPath;
  let next = removeLogo ? null : before;
  try {
    if (bytes && checked?.ok) {
      next = logoPath(checked.ext);
      // The type comes from the bytes, never the browser.
      await store.uploadBrandLogo(next, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: checked.contentType }), checked.contentType);
    }
    await store.updateSettings({ ...parsed.value, brandLogoPath: next });
  } catch (error) {
    console.error("save branding failed", error instanceof Error ? error.name : typeof error);
    if (next && next !== before) await store.removeBrandLogo(next).catch(() => undefined);
    return { ok: false, message: "Couldn't save the branding. Please try again." };
  }
  if (before && before !== next && isLogoPath(before)) {
    // Best effort: a leftover file is harmless (private, and nothing points at it).
    await store.removeBrandLogo(before).catch((error: unknown) => console.error("old logo not removed", error instanceof Error ? error.name : typeof error));
  }
  revalidatePath("/admin/settings/branding");
  revalidatePath("/admin/recognition/qr-codes");
  return { ok: true, message: "Saved. QR pages and new downloads use it now." };
}
