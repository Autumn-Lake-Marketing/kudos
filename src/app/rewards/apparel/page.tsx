import type { Metadata } from "next";
import { StoreCategoryView } from "@/components/shop/StoreCategoryView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Apparel" };

/** Rewards: Apparel (one category of the store; see StoreCategoryView). */
export default async function ApparelPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return StoreCategoryView({ category: "apparel", searchParams });
}
