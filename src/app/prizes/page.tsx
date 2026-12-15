import type { Metadata } from "next";
import { StoreHome } from "@/components/shop/StoreHome";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Rewards" };

/** The store at its older address (the sidebar links to /rewards; both show the same home, Slack links here). */
export default async function PrizesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return StoreHome({ searchParams, basePath: "/prizes" });
}
