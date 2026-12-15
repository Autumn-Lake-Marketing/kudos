import type { Metadata } from "next";
import { StoreHome } from "@/components/shop/StoreHome";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Rewards" };

/** Rewards: the store's home (categories, new gift cards, featured and new). */
export default async function RewardsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return StoreHome({ searchParams, basePath: "/rewards" });
}
