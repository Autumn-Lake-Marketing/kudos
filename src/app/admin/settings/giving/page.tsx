import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { canManageGiving } from "@/lib/auth/authorize";
import { requireAdminPage } from "@/lib/auth/guards";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Point giving" };

/** Settings → Point giving (owners and super admins): the giving mode card on the Settings page. */
export default async function PointGivingPage() {
  const admin = await requireAdminPage("/admin/settings/giving");
  redirect(canManageGiving(admin) ? "/admin/settings#point-giving" : "/admin/settings");
}
