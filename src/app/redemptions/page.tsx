import type { Metadata } from "next";
import { MyRedemptionsView } from "@/components/shop/MyRedemptionsView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "My redemptions" };

/** My requests at its older address (the sidebar links to /rewards/history; both show the same page). */
export default async function MyRedemptionsPage() {
  return MyRedemptionsView({ next: "/redemptions" });
}
