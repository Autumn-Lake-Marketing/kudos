import type { Metadata } from "next";
import { StoreCategoryView } from "@/components/shop/StoreCategoryView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Gift cards" };

/** Rewards: Gift cards (one category of the store; see StoreCategoryView). */
export default async function GiftCardsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return StoreCategoryView({ category: "gift_cards", searchParams });
}
