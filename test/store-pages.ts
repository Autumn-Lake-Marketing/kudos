import { renderToStaticMarkup } from "react-dom/server";
import type { PrizeCategory } from "@/lib/domain/types";

type Query = Record<string, string>;
type Page = (props: { searchParams: Promise<Query> }) => Promise<React.ReactNode>;

/** Each category's page module (src/app/rewards/<slug>/page.tsx), loaded after the test's mocks. */
const CATEGORY_PAGES: Record<PrizeCategory, () => Promise<{ default: Page }>> = {
  gift_cards: () => import("@/app/rewards/gift-cards/page"),
  premium_gifts: () => import("@/app/rewards/premium-gifts/page"),
  apparel: () => import("@/app/rewards/apparel/page"),
  experiences: () => import("@/app/rewards/experiences/page"),
  give_back: () => import("@/app/rewards/give-back/page"),
};

/**
 * The page an old shop link lands on since the Rewards store: /rewards?category=<c>&… is now the
 * category's own page (/rewards/<slug>?…) and /rewards?… without one is All rewards
 * (/rewards/all?…), with the same search, filters, sort and grouping. Renders it to HTML.
 */
export async function storePageHtml(query: Query = {}): Promise<string> {
  const { category, ...rest } = query;
  const page = category ? (await CATEGORY_PAGES[category as PrizeCategory]()).default : (await import("@/app/rewards/all/page")).default;
  return renderToStaticMarkup(await page({ searchParams: Promise.resolve(rest) }));
}
