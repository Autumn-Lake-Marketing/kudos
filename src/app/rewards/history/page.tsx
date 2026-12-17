import type { Metadata } from "next";
import { MyRedemptionsView } from "@/components/shop/MyRedemptionsView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "My redemptions" };

/** Rewards → My requests: what they asked for and where each one is. */
export default async function RewardsHistoryPage() {
  return MyRedemptionsView({ next: "/rewards/history" });
}
