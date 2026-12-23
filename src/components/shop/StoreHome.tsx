import Link from "next/link";
import { LinkProgress } from "@/components/LinkProgress";
import { notFound, redirect } from "next/navigation";
import { StorePhoto } from "./StorePhoto";
import { Header } from "@/components/Header";
import { RewardCard, type RewardCardContext } from "@/components/shop/RewardCard";
import { CategoryArt, NoTeammateNotice, StoreBalance } from "@/components/shop/StoreParts";
import type { Prize } from "@/lib/domain/types";
import { getShopPage } from "@/lib/shop/context";
import {
  ALL_REWARDS_PATH,
  categoryPath,
  categoryTiles,
  FEATURED_LABEL,
  FEATURED_PATH,
  homeRows,
  itemCount,
  legacyShopHref,
  NEW_GIFT_CARDS_LABEL,
  newPrizeIds,
  type CategoryTile,
} from "@/lib/shop/storefront";

/** "New gift cards"'s See all: the Gift cards page, newest first. */
const NEW_GIFT_CARDS_HREF = `${categoryPath("gift_cards")}?sort=newest`;

/**
 * The Rewards home (/rewards, and /prizes for older links): the points balance, a
 * search over everything, a tile per category (members don't see an empty one; admins see it
 * marked Empty), then a row of New gift cards and a row of Featured and new, each with See all.
 * Old shop links with a category or filters (/rewards?category=gift_cards&q=…) are sent to the
 * matching category page with the same filters (legacyShopHref()).
 */
export async function StoreHome({ searchParams, basePath }: { searchParams: Promise<Record<string, string | string[] | undefined>>; basePath: "/prizes" | "/rewards" }) {
  const { user, me, isAdmin, sidebar, config, data, available } = await getShopPage(basePath, async (store, pending) => {
    const [prizes, settings, admin, params] = await Promise.all([store.listPrizes(), pending.config, pending.isAdmin, searchParams]);
    if (!settings.pointsEnabled) notFound();
    const old = legacyShopHref(params);
    if (old) redirect(old);

    const now = new Date();
    const tiles = categoryTiles(prizes, { isAdmin: admin, now });
    const rows = homeRows(prizes, now);
    const cover = (p: Prize) => p.images.slice(0, 1);
    const urls = await store.prizeImageUrls([...tiles.flatMap((t) => t.pictures), ...rows.newGiftCards.flatMap(cover), ...rows.featuredAndNew.flatMap(cover)]);
    return { prizes, now, tiles, rows, urls };
  });
  const { prizes, now, tiles, rows, urls } = data;
  const ctx: RewardCardContext = { urls, dollarsPerPoint: config.dollarsPerPoint, now, available, fresh: newPrizeIds(prizes, now), showCategory: true };

  // A row's cards carry their category's tag only where categories mix (not in New gift cards).
  const row = (id: string, title: string, href: string, items: Prize[], showCategory: boolean) =>
    items.length === 0 ? null : (
      <section className="store-row" aria-labelledby={id}>
        <div className="store-row-head">
          <h2 id={id}>{title}</h2>
          <Link href={href} prefetch={false} className="store-see-all" aria-label={`See all ${title.toLowerCase()}`}>
            See all <span aria-hidden="true">→</span>
            <LinkProgress />
          </Link>
        </div>
        <ul className="store-grid store-grid-row">
          {items.map((p) => (
            <RewardCard key={p.id} prize={p} ctx={{ ...ctx, showCategory }} heading="h3" />
          ))}
        </ul>
      </section>
    );

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} sidebar={sidebar} points={config} />
      <main className="page store">
        <div className="store-hero">
          <svg className="store-ribbon" viewBox="0 0 290 190" aria-hidden="true" fill="none">
            <path d="M10 210C42 150 181 109 166 38C157 -6 82 32 119 95C149 147 227 108 258 52" stroke="currentColor" strokeWidth="22" />
            <path d="M72 217Q93 157 148 104C215 42 260 98 221 133C180 170 107 103 60 -27" stroke="currentColor" strokeWidth="14" />
            <path d="m56 71 5 13 13 5-13 5-5 13-5-13-13-5 13-5zm158-60 4 10 10 4-10 4-4 10-4-10-10-4 10-4z" fill="currentColor" />
          </svg>
          <div className="store-hero-text">
            <h1>Rewards</h1>
            <form className="store-search" method="get" action={ALL_REWARDS_PATH} role="search" aria-label="Search all rewards">
              <label className="visually-hidden" htmlFor="store-search">
                Search all rewards
              </label>
              <input id="store-search" type="search" name="q" maxLength={80} placeholder="Search rewards" />
              <button type="submit" className="button primary small">
                Search
              </button>
            </form>
          </div>
          <div className="store-hero-side">
            {available !== null ? <StoreBalance points={available} /> : null}
            <Link href="/rewards/history" prefetch={false} className="button secondary small">
              My redemptions
              <LinkProgress />
            </Link>
          </div>
        </div>
        {!me ? <NoTeammateNotice /> : null}

        <section className="store-categories" aria-labelledby="store-categories-title">
          <div className="store-row-head">
            <h2 id="store-categories-title">Shop by category</h2>
            <Link href={ALL_REWARDS_PATH} prefetch={false} className="store-see-all" aria-label="See all rewards">
              See all <span aria-hidden="true">→</span>
              <LinkProgress />
            </Link>
          </div>
          <ul className="store-tiles">
            {tiles.map((tile) => (
              <CategoryTileCard key={tile.category} tile={tile} urls={urls} />
            ))}
          </ul>
        </section>

        {row("store-new-gift-cards", NEW_GIFT_CARDS_LABEL, NEW_GIFT_CARDS_HREF, rows.newGiftCards, false)}
        {row("store-featured", FEATURED_LABEL, FEATURED_PATH, rows.featuredAndNew, true)}
      </main>
    </>
  );
}

/** One category's tile: its pictures (a 2 × 2 mosaic, one picture, or our line art), name and count. */
function CategoryTileCard({ tile, urls }: { tile: CategoryTile; urls: Map<string, string> }) {
  const pictures = tile.pictures.filter((img) => urls.has(img.id));
  const premium = tile.category === "premium_gifts";
  const shown = pictures.length >= 4 ? pictures.slice(0, 4) : pictures.slice(0, 1);
  return (
    <li>
      <Link href={tile.href} prefetch={false} className={tile.count === 0 ? "store-tile empty" : "store-tile"}>
        <div className={shown.length > 1 ? "store-tile-media mosaic" : "store-tile-media"} aria-hidden="true">
          {shown.length === 0 ? (
            <CategoryArt category={tile.category} />
          ) : (
            shown.map((img) => (
              <StorePhoto key={img.id} photoId={img.storagePath && !img.url ? img.id : undefined}
                src={urls.get(img.id)!} alt="" loading={premium ? "eager" : "lazy"} fetchPriority={premium ? "high" : undefined} />
            ))
          )}
        </div>
        <div className="store-tile-text">
          <h3>{tile.label}</h3>
          <span className="store-tile-count">
            {itemCount(tile.count)}
            {tile.count === 0 ? <span className="pill">Empty</span> : null}
          </span>
        </div>
        <LinkProgress />
      </Link>
    </li>
  );
}
