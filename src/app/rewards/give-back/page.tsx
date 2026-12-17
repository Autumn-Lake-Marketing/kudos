import type { Metadata } from "next";
import { StoreCategoryView } from "@/components/shop/StoreCategoryView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Give back" };

/** Rewards: Give back (one category of the store; see StoreCategoryView). */
export default async function GiveBackPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return StoreCategoryView({ category: "give_back", searchParams });
}
