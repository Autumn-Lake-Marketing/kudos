import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireAdminPage } from "@/lib/auth/guards";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Rewards" };

/** Admin → Rewards: its Overview is the prize list. */
export default async function RewardsAdminPage() {
  await requireAdminPage("/admin/rewards");
  redirect("/admin/prizes");
}
