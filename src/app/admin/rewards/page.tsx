import { redirect } from "next/navigation";
import { requireAdminPage } from "@/lib/auth/guards";

export const dynamic = "force-dynamic";

/** Admin → Rewards: its Overview is the prize list. */
export default async function RewardsAdminPage() {
  await requireAdminPage("/admin/rewards");
  redirect("/admin/prizes");
}
