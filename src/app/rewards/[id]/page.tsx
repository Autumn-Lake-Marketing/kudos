import type { Metadata } from "next";
import { PrizeDetailView } from "@/components/shop/PrizeDetailView";
import { memberTitleFrom } from "@/lib/meta/page-titles";
import { isVisibleInShop } from "@/lib/points/catalogue";

export const dynamic = "force-dynamic";

/** The tab: the reward's name when the shop shows it to them (the page's own checks), else "Reward". */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return memberTitleFrom("Reward", async (store) => {
    const [config, prize] = await Promise.all([store.getPointsConfig(), store.getPrize(id)]);
    return config.pointsEnabled && prize && isVisibleInShop(prize) ? prize.name : null;
  });
}

/** A reward's own page: photos, description, points and Redeem (see PrizeDetailView). */
export default async function RewardPage(props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return PrizeDetailView(props);
}
