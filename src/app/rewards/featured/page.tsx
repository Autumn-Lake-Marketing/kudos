import type { Metadata } from "next";
import { StoreFeaturedView } from "@/components/shop/StoreCategoryView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Featured and new" };

/** Rewards: every featured and new reward (the home row's See all). */
export default async function FeaturedRewardsPage() {
  return StoreFeaturedView();
}
