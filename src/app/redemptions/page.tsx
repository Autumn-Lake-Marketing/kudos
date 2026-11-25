import { MyRedemptionsView } from "@/components/shop/MyRedemptionsView";

export const dynamic = "force-dynamic";

/** My requests at its older address (the sidebar links to /rewards/history; both show the same page). */
export default async function MyRedemptionsPage() {
  return MyRedemptionsView({ next: "/redemptions" });
}
