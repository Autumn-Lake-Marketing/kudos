import type { Metadata } from "next";
import { StoreCategoryView } from "@/components/shop/StoreCategoryView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Premium gifts" };

/** Rewards: Premium gifts (one category of the store; see StoreCategoryView). */
export default async function PremiumGiftsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return StoreCategoryView({ category: "premium_gifts", searchParams });
}
