import { PrizeDetailView } from "@/components/shop/PrizeDetailView";

export const dynamic = "force-dynamic";

/** A reward's own page: photos, description, points and Redeem (see PrizeDetailView). */
export default async function RewardPage(props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return PrizeDetailView(props);
}
