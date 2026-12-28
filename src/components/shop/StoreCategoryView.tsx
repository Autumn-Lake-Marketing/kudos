import Link from "next/link";
import { LinkProgress } from "@/components/LinkProgress";
import { notFound } from "next/navigation";
import { Header } from "@/components/Header";
import { RewardCard, type RewardCardContext } from "@/components/shop/RewardCard";
import { BrandFilter, FilterChips, StoreResults } from "@/components/shop/StoreFilters";
import { NoTeammateNotice, StoreBalance, StoreBreadcrumb } from "@/components/shop/StoreParts";
import type { PrizeCategory } from "@/lib/domain/types";
import {
  brandOptions,
  CATEGORY_LABELS,
  filterPrizes,
  giftCardGroups,
  groupByBrand,
  isVisibleInShop,
  knownBrand,
  parseShopFilters,
  productTypeOptions,
  SHOP_SORT_LABELS,
  SHOP_SORTS,
  type ShopFilters,
} from "@/lib/points/catalogue";
import { isProductType, PRODUCT_TYPE_LABELS } from "@/lib/points/product-types";
import { getShopPage } from "@/lib/shop/context";
import { activeFilters, ALL_REWARDS_LABEL, ALL_REWARDS_PATH, categoryPath, featuredAndNew, FEATURED_LABEL, FEATURED_PATH, itemCount, newPrizeIds, storeHref } from "@/lib/shop/storefront";

/** An id for a brand heading. */
const slug = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "brand";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * A category's page (/rewards/gift-cards, /rewards/premium-gifts, …), or every category at once
 * (All rewards, /rewards/all: the home's search lands here): the breadcrumb back to the store, the
 * balance, the gift card subcategories (`?group=`), the product types (`?product_type=`, where
 * there are things we ship) and brands (`?brand=`), one toolbar (search, points range, in stock
 * only, sort, group by brand: the same parameters as before), the result count with a pill per
 * filter, and the grid of same-size cards, in brand sections when grouped. The category is the
 * page's own; a stray `?category=` is ignored, and so is a brand nothing on the page has. Each
 * count is what picking that choice would leave, with the other filters as they are.
 */
export async function StoreCategoryView({ category, searchParams }: { category: PrizeCategory | null; searchParams: SearchParams }) {
  const path = categoryPath(category);
  const { user, me, isAdmin, sidebar, config, data, available } = await getShopPage(path, async (store, pending) => {
    const [prizes, settings, params] = await Promise.all([store.listPrizes({ category: category ?? undefined }), pending.config, searchParams]);
    if (!settings.pointsEnabled) notFound();
    const parsed = parseShopFilters(params);
    const filters: ShopFilters = {
      ...parsed,
      category,
      // A subcategory only means something under Gift cards, a product type where there are things we ship.
      group: category === "gift_cards" ? parsed.group : null,
      productType: category === null || category === "premium_gifts" ? parsed.productType : null,
      brand: knownBrand(prizes, parsed.brand),
    };
    const now = new Date();
    const shown = filterPrizes(prizes, filters, settings.dollarsPerPoint, now);
    const urls = await store.prizeImageUrls(shown.flatMap((p) => p.images.slice(0, 1)));
    return { prizes, filters, now, shown, urls };
  });
  const { prizes, filters, now, shown, urls } = data;
  const sections = filters.byBrand ? groupByBrand(shown) : null;
  const total = prizes.filter((p) => isVisibleInShop(p) && (category === null || p.category === category)).length;
  const groups = category === "gift_cards" ? giftCardGroups(prizes) : [];
  const filtered = activeFilters(filters).length > 0;
  // With one filter off and the rest on: what its choices would leave. (A choice that's on stays listed, even at 0.)
  const without = (patch: Partial<ShopFilters>) => filterPrizes(prizes, { ...filters, ...patch }, config.dollarsPerPoint, now);
  const anyBrand = without({ brand: null });
  const brands = brandOptions(anyBrand);
  if (filters.brand && !brands.some((o) => o.value === filters.brand)) brands.unshift({ value: filters.brand, label: filters.brand, count: 0 });
  const anyType = category === null || category === "premium_gifts" ? without({ productType: null }) : [];
  const types = productTypeOptions(anyType);
  if (filters.productType && !types.some((o) => o.value === filters.productType)) types.unshift({ value: filters.productType, label: PRODUCT_TYPE_LABELS[filters.productType], count: 0 });
  const label = category ? CATEGORY_LABELS[category] : ALL_REWARDS_LABEL;
  const ctx: RewardCardContext = { urls, dollarsPerPoint: config.dollarsPerPoint, now, available, fresh: newPrizeIds(prizes, now), showCategory: category === null };

  const firstRow = new Set((sections?.flatMap((section) => section.prizes) ?? shown).slice(0, 4));

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} sidebar={sidebar} points={config} />
      <main className="page store">
        <StoreBreadcrumb current={label} />
        <div className="store-page-head">
          <div>
            <h1>{label}</h1>
            <p className="muted">{itemCount(total)}</p>
          </div>
          {available !== null ? <StoreBalance points={available} compact /> : null}
        </div>
        {!me ? <NoTeammateNotice /> : null}

        {groups.length > 0 ? (
          <nav className="category-tabs store-subcategories" aria-label="Gift card types">
            <Link href={storeHref(filters, { group: null })} prefetch={false} className={!filters.group ? "chip selected" : "chip"} aria-current={!filters.group ? "page" : undefined}>
              All gift cards <span>{total}</span>
              <LinkProgress />
            </Link>
            {groups.map((g) => (
              <Link
                key={g.id}
                href={storeHref(filters, { group: g.id })}
                prefetch={false}
                className={filters.group === g.id ? "chip selected" : "chip"}
                aria-current={filters.group === g.id ? "page" : undefined}
              >
                {g.label} <span>{g.count}</span>
                <LinkProgress />
              </Link>
            ))}
          </nav>
        ) : null}

        {types.length > 0 || brands.length > 0 ? (
          <div className="store-facets">
            {types.length > 0 ? (
              <FilterChips
                label="Type"
                allLabel="All types"
                total={anyType.length}
                options={types}
                chosen={filters.productType ?? null}
                hrefFor={(value) => storeHref(filters, { productType: isProductType(value) ? value : null })}
              />
            ) : null}
            {brands.length > 0 ? (
              <BrandFilter label="Brand" allLabel="All brands" total={anyBrand.length} options={brands} chosen={filters.brand ?? null} hrefFor={(value) => storeHref(filters, { brand: value })} />
            ) : null}
          </div>
        ) : null}

        {/* Keyed on the URL: after a link changes the filters, the fields show the new ones. */}
        <form className="store-toolbar" method="get" action={path} key={storeHref(filters)} role="search" aria-label={`Search and filter ${label.toLowerCase()}`}>
          <label className="field store-toolbar-search">
            <span>Search</span>
            <input type="search" name="q" maxLength={80} defaultValue={filters.query ?? ""} placeholder="Headphones, coffee, tumbler…" />
          </label>
          {filters.group ? <input type="hidden" name="group" value={filters.group} /> : null}
          {filters.brand ? <input type="hidden" name="brand" value={filters.brand} /> : null}
          {filters.productType ? <input type="hidden" name="product_type" value={filters.productType} /> : null}
          <div className="store-toolbar-filters">
            <span className="store-toolbar-range">
              <label className="field inline">
                <span>Points from</span>
                <input type="number" name="min" min={0} step={1} inputMode="numeric" defaultValue={filters.minPoints ?? ""} placeholder="0" />
              </label>
              <label className="field inline">
                <span>to</span>
                <input type="number" name="max" min={0} step={1} inputMode="numeric" defaultValue={filters.maxPoints ?? ""} placeholder="Any" />
              </label>
            </span>
            <label className="field inline">
              <span>Sort by</span>
              <select name="sort" defaultValue={filters.sort ?? "featured"}>
                {SHOP_SORTS.map((sort) => (
                  <option key={sort} value={sort}>
                    {SHOP_SORT_LABELS[sort]}
                  </option>
                ))}
              </select>
            </label>
            <label className="check">
              <input type="checkbox" name="stock" value="1" defaultChecked={filters.inStockOnly} /> In stock only
            </label>
            <label className="check">
              <input type="checkbox" name="view" value="brand" defaultChecked={filters.byBrand} /> Group by brand
            </label>
          </div>
          <div className="store-toolbar-actions">
            <button type="submit" className="button primary small">
              Apply
            </button>
          </div>
        </form>

        <StoreResults count={shown.length} filters={filters} />

        {shown.length === 0 ? (
          <p className="card muted empty">
            {filters.query ? (
              `Nothing matches “${filters.query}”. Try another word or clear the search.`
            ) : filtered || filters.group ? (
              "Nothing matches these filters. Take one off above, or clear them all."
            ) : (
              <>
                Nothing here yet. <Link prefetch={false} href={ALL_REWARDS_PATH}>See all rewards<LinkProgress /></Link>
              </>
            )}
          </p>
        ) : sections ? (
          sections.map((section) => (
            <section key={section.brand ?? "more"} className="brand-section" aria-labelledby={`brand-${slug(section.label)}`}>
              <h2 className="brand-heading" id={`brand-${slug(section.label)}`}>
                {section.label} <span className="muted small">{section.count}</span>
              </h2>
              <ul className="store-grid">
                {section.prizes.map((p) => (
                  <RewardCard key={p.id} prize={p} ctx={ctx} priority={firstRow.has(p)} heading="h3" />
                ))}
              </ul>
            </section>
          ))
        ) : (
          <ul className="store-grid">
            {shown.map((p) => (
              <RewardCard key={p.id} prize={p} ctx={ctx} priority={firstRow.has(p)} heading="h2" />
            ))}
          </ul>
        )}
      </main>
    </>
  );
}

/**
 * Every featured and new reward (/rewards/featured, the home row's "See all"): the featured ones
 * first in the admins' order, then what was added in the last 30 days, newest first.
 */
export async function StoreFeaturedView() {
  const { user, me, isAdmin, sidebar, config, data, available } = await getShopPage(FEATURED_PATH, async (store, pending) => {
    const [prizes, settings] = await Promise.all([store.listPrizes(), pending.config]);
    if (!settings.pointsEnabled) notFound();
    const now = new Date();
    const shown = featuredAndNew(prizes, now);
    const urls = await store.prizeImageUrls(shown.flatMap((p) => p.images.slice(0, 1)));
    return { prizes, now, shown, urls };
  });
  const { prizes, now, shown, urls } = data;
  const ctx: RewardCardContext = { urls, dollarsPerPoint: config.dollarsPerPoint, now, available, fresh: newPrizeIds(prizes, now), showCategory: true };

  const firstRow = new Set(shown.slice(0, 4));

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} sidebar={sidebar} points={config} />
      <main className="page store">
        <StoreBreadcrumb current={FEATURED_LABEL} />
        <div className="store-page-head">
          <div>
            <h1>{FEATURED_LABEL}</h1>
            <p className="muted">Picked by your admins, and everything added in the last 30 days.</p>
          </div>
          {available !== null ? <StoreBalance points={available} compact /> : null}
        </div>
        {!me ? <NoTeammateNotice /> : null}
        {shown.length === 0 ? (
          <p className="card muted empty">
            Nothing featured or new right now. <Link prefetch={false} href={ALL_REWARDS_PATH}>See all rewards<LinkProgress /></Link>
          </p>
        ) : (
          <ul className="store-grid">
            {shown.map((p) => (
              <RewardCard key={p.id} prize={p} ctx={ctx} priority={firstRow.has(p)} heading="h2" />
            ))}
          </ul>
        )}
      </main>
    </>
  );
}
