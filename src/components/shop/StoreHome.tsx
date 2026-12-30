import Link from "next/link";
import { LinkProgress } from "@/components/LinkProgress";
import { notFound, redirect } from "next/navigation";
import { Header } from "@/components/Header";
import type { RewardCardContext } from "@/components/shop/RewardCard";
import { StoreResults } from "@/components/shop/StoreFilters";
import { StoreEmpty, StoreGrid } from "@/components/shop/StoreGrid";
import { CategoryArt, NoTeammateNotice, StoreBalance } from "@/components/shop/StoreParts";
import { StorePillBar } from "@/components/shop/StorePillBar";
import { brandOptions, filterPrizes, knownBrand, parseShopFilters, productTypeOptions, type ShopFilters } from "@/lib/points/catalogue";
import { getShopPage } from "@/lib/shop/context";
import { categoryTiles, FEATURED_LABEL, FEATURED_PATH, hiddenFields, homeBrands, homeHref, itemCount, legacyShopHref, newPrizeIds, STORE_HOME } from "@/lib/shop/storefront";

/**
 * The Rewards home (/rewards, and /prizes for older links): the points balance and a search, links to the
 * category pages, a few brands to start from, then one pill bar and one grid of everything in the shop
 * (gifts, gift cards and the rest). Every choice is in the address (homeHref()) and stays on /rewards; a
 * brand nothing here has is ignored. Each count is what picking that choice would leave, with the other
 * filters as they are. Old shop links with a category (/rewards?category=gift_cards&q=…) are sent to the
 * category's page with the same filters (legacyShopHref()).
 */
export async function StoreHome({ searchParams, basePath }: { searchParams: Promise<Record<string, string | string[] | undefined>>; basePath: "/prizes" | "/rewards" }) {
  const { user, me, isAdmin, sidebar, config, data, available } = await getShopPage(basePath, async (store, pending) => {
    const [prizes, settings, params] = await Promise.all([store.listPrizes(), pending.config, searchParams]);
    if (!settings.pointsEnabled) notFound();
    const old = legacyShopHref(params);
    if (old) redirect(old);

    const now = new Date();
    const parsed = parseShopFilters(params);
    const filters: ShopFilters = { ...parsed, category: null, group: null, brand: knownBrand(prizes, parsed.brand) };
    const shown = filterPrizes(prizes, filters, settings.dollarsPerPoint, now);
    const urls = await store.prizeImageUrls(shown.flatMap((p) => p.images.slice(0, 1)));
    return { prizes, filters, now, shown, urls };
  });
  const { prizes, filters, now, shown, urls } = data;
  const without = (patch: Partial<ShopFilters>) => filterPrizes(prizes, { ...filters, ...patch }, config.dollarsPerPoint, now);
  const anyBrand = without({ brand: null });
  const anyType = without({ productType: null });
  const facets = {
    types: productTypeOptions(anyType, filters.productType),
    anyType: anyType.length,
    brands: brandOptions(prizes, anyBrand, filters.brand),
    anyBrand: anyBrand.length,
  };
  const ctx: RewardCardContext = { urls, dollarsPerPoint: config.dollarsPerPoint, now, available, fresh: newPrizeIds(prizes, now), showCategory: true };
  const tiles = categoryTiles(prizes, { isAdmin });
  // The same brands whatever is chosen, each with what picking it would leave.
  const brands = homeBrands(prizes).map((b) => ({ ...b, count: facets.brands.find((o) => o.value === b.value)?.count ?? 0 }));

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
            {/* Keyed on the search, so the box follows a cleared or shared one. */}
            <form className="store-search" method="get" action={STORE_HOME} role="search" aria-label="Search all rewards" key={filters.query ?? ""}>
              <label className="visually-hidden" htmlFor="store-search">
                Search all rewards
              </label>
              <input id="store-search" type="search" name="q" maxLength={80} defaultValue={filters.query ?? ""} placeholder="Search rewards" />
              {hiddenFields(homeHref(filters), ["q"]).map(([name, value]) => (
                <input key={name} type="hidden" name={name} value={value} />
              ))}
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

        <nav className="store-tiles" aria-label="Reward categories">
          {tiles.map((tile) => (
            <Link key={tile.category} href={tile.href} prefetch={false} className={tile.count === 0 ? "store-tile empty" : "store-tile"}>
              <CategoryArt category={tile.category} />
              {tile.label} <span className="store-tile-count">{tile.count === 0 ? "Empty" : tile.count.toLocaleString("en-US")}</span>
              <LinkProgress />
            </Link>
          ))}
          <Link href={FEATURED_PATH} prefetch={false} className="store-tile">
            {FEATURED_LABEL}
            <LinkProgress />
          </Link>
        </nav>

        {brands.length > 0 ? (
          <nav className="store-brands" aria-labelledby="store-brands-title">
            <h2 id="store-brands-title">Shop by brand</h2>
            <ul>
              {brands.map((b) => (
                <li key={b.value}>
                  <Link
                    href={homeHref(filters, { brand: b.value === filters.brand ? null : b.value })}
                    prefetch={false}
                    scroll={false}
                    className={b.value === filters.brand ? "store-brand selected" : "store-brand"}
                    aria-current={b.value === filters.brand ? "true" : undefined}
                  >
                    <span className="store-brand-name">{b.label}</span> <span className="store-brand-count">{itemCount(b.count)}</span>
                    <LinkProgress />
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}

        <section aria-labelledby="store-all-title">
          <h2 className="visually-hidden" id="store-all-title">
            All rewards
          </h2>
          <StorePillBar filters={filters} facets={facets} />
          <StoreResults count={shown.length} filters={filters} hrefFor={homeHref} />
          {shown.length > 0 ? (
            <StoreGrid prizes={shown} byBrand={filters.byBrand === true} ctx={ctx} heading="h3" />
          ) : (
            <StoreEmpty filters={filters} clearHref={homeHref} nothingHere="Nothing here yet. New rewards show up as soon as an admin adds them." />
          )}
        </section>
      </main>
    </>
  );
}
