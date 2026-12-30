import type { Metadata } from "next";
import { StoreCategoryView } from "@/components/shop/StoreCategoryView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Experiences" };

/** Rewards: Experiences (one category of the store; see StoreCategoryView). */
export default async function ExperiencesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return StoreCategoryView({ category: "experiences", searchParams });
}
