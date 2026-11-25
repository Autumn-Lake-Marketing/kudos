import { MyRedemptionsView } from "@/components/shop/MyRedemptionsView";

export const dynamic = "force-dynamic";

/** Rewards → My requests: what they asked for and where each one is. */
export default async function RewardsHistoryPage() {
  return MyRedemptionsView({ next: "/rewards/history" });
}
