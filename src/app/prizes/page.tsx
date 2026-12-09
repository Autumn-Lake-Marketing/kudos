import type { Metadata } from "next";
import { ShopView } from "@/components/shop/ShopView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Rewards" };

/** The shop at its older address (the sidebar links to /rewards; both show the same page). */
export default async function PrizesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return ShopView({ searchParams, basePath: "/prizes" });
}
