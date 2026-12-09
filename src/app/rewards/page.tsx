import type { Metadata } from "next";
import { ShopView } from "@/components/shop/ShopView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Rewards" };

/** Rewards: the shop (gift cards, premium gifts and the rest) with search. */
export default async function RewardsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return ShopView({ searchParams, basePath: "/rewards" });
}
