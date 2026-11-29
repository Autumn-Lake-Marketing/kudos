import { SalePrice } from "@/components/shop/SalePrice";
import { isSaleActive } from "@/lib/points/premium";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Header } from "@/components/Header";
import { PrizeImage } from "@/components/shop/PrizeImage";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  filterPrizes,
  giftCardGroups,
  isInStock,
  minCost,
  parseShopFilters,
  prizeOptions,
  type ShopFilters,
} from "@/lib/points/catalogue";
import { balanceOf } from "@/lib/points/math";
import { getShopContext } from "@/lib/shop/context";

function shopHref(basePath: string, filters: ShopFilters, patch: Partial<ShopFilters>): string {
  const f = { ...filters, ...patch };
  const params = new URLSearchParams();
  if (f.query) params.set("q", f.query);
  if (f.category) params.set("category", f.category);
  if (f.group && f.category === "gift_cards") params.set("group", f.group);
  if (f.minPoints !== null) params.set("min", String(f.minPoints));
  if (f.maxPoints !== null) params.set("max", String(f.maxPoints));
  if (f.inStockOnly) params.set("stock", "1");
  const query = params.toString();
  return query ? `${basePath}?${query}` : basePath;
}

/**
 * The member shop (Rewards): gift cards, premium gifts and the rest, with search, categories and
 * filters. Served at /rewards (the sidebar's Rewards) and at /prizes (older links keep working).
 */
export async function ShopView({ searchParams, basePath }: { searchParams: Promise<Record<string, string | string[] | undefined>>; basePath: "/prizes" | "/rewards" }) {
  const { user, store, me, isAdmin, config } = await getShopContext(basePath);
  if (!config.pointsEnabled) notFound();

  const parsed = parseShopFilters(await searchParams);
  // A subcategory only means something under Gift cards.
  const filters: ShopFilters = parsed.category === "gift_cards" ? parsed : { ...parsed, group: null };
  const [prizes, own] = await Promise.all([store.listPrizes(), me ? store.listLedger({ personId: me.id }) : Promise.resolve([])]);
  const shown = filterPrizes(prizes, filters, config.dollarsPerPoint);
  const urls = await store.prizeImageUrls(shown.flatMap((p) => p.images.slice(0, 1)));
  const available = me ? balanceOf(own, me.id).available : 0;
  const counts = new Map(CATEGORIES.map((c) => [c, prizes.filter((p) => p.category === c).length]));
  const groups = filters.category === "gift_cards" ? giftCardGroups(prizes) : [];
  const filtered = filters.minPoints !== null || filters.maxPoints !== null || filters.inStockOnly || filters.query !== null;

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} points={config} />
      <main className="page">
        <div className="shop-head">
          <div>
            <h1>Rewards</h1>
            <p className="muted">Turn the points your teammates gave you into something nice.</p>
          </div>
          {me ? (
            <p className="balance-chip" aria-label="Your balance">
              <strong>{available.toLocaleString("en-US")}</strong> points to spend
            </p>
          ) : null}
        </div>
        <nav className="category-tabs" aria-label="Rewards">
          <Link href={basePath} className="chip selected" aria-current="page">
            Shop
          </Link>
          <Link href="/rewards/history" className="chip">
            My redemptions
          </Link>
        </nav>
        {!me ? (
          <div className="notice">We couldn&apos;t match your sign-in email to a teammate, so you can browse but not redeem.</div>
        ) : null}

        <nav className="category-tabs" aria-label="Categories">
          <Link href={shopHref(basePath, filters, { category: null })} className={filters.category === null ? "chip selected" : "chip"} aria-current={filters.category === null ? "page" : undefined}>
            All <span>{prizes.length}</span>
          </Link>
          {CATEGORIES.map((c) => (
            <Link
              key={c}
              href={shopHref(basePath, filters, { category: c, group: null })}
              className={filters.category === c ? "chip selected" : "chip"}
              aria-current={filters.category === c && !filters.group ? "page" : undefined}
            >
              {CATEGORY_LABELS[c]} <span>{counts.get(c)}</span>
            </Link>
          ))}
        </nav>
        {groups.length > 0 ? (
          <nav className="category-tabs subcategory-tabs" aria-label="Gift card types">
            <Link href={shopHref(basePath, filters, { group: null })} className={!filters.group ? "chip selected" : "chip"} aria-current={!filters.group ? "page" : undefined}>
              All gift cards <span>{counts.get("gift_cards")}</span>
            </Link>
            {groups.map((g) => (
              <Link
                key={g.id}
                href={shopHref(basePath, filters, { group: g.id })}
                className={filters.group === g.id ? "chip selected" : "chip"}
                aria-current={filters.group === g.id ? "page" : undefined}
              >
                {g.label} <span>{g.count}</span>
              </Link>
            ))}
          </nav>
        ) : null}

        <form className="filter-bar" method="get" action={basePath}>
          <label className="field inline search">
            <span>Search</span>
            <input type="search" name="q" maxLength={80} defaultValue={filters.query ?? ""} placeholder="Headphones, coffee, tumbler…" />
          </label>
          {filters.category ? <input type="hidden" name="category" value={filters.category} /> : null}
          {filters.group ? <input type="hidden" name="group" value={filters.group} /> : null}
          <label className="field inline">
            <span>Points from</span>
            <input type="number" name="min" min={0} step={1} inputMode="numeric" defaultValue={filters.minPoints ?? ""} placeholder="0" />
          </label>
          <label className="field inline">
            <span>to</span>
            <input type="number" name="max" min={0} step={1} inputMode="numeric" defaultValue={filters.maxPoints ?? ""} placeholder="Any" />
          </label>
          <label className="check">
            <input type="checkbox" name="stock" value="1" defaultChecked={filters.inStockOnly} /> In stock only
          </label>
          <button type="submit" className="button secondary small">
            Apply
          </button>
          {filtered ? (
            <Link href={shopHref(basePath, filters, { minPoints: null, maxPoints: null, inStockOnly: false, query: null })} className="button ghost small">
              Clear filters
            </Link>
          ) : null}
        </form>

        {shown.length === 0 ? (
          <p className="card muted empty">{filters.query ? `Nothing matches “${filters.query}”. Try another word or clear the search.` : "No prizes match. Try another category or clear the filters."}</p>
        ) : (
          <ul className="prize-grid">
            {shown.map((p) => {
              const cost = minCost(p, config.dollarsPerPoint) ?? 0;
              const inStock = isInStock(p);
              const options = prizeOptions(p, config.dollarsPerPoint);
              const several = options.length > 1 || options[0]?.kind === "amount";
              const short = cost - available;
              return (
                <li key={p.id}>
                  <Link href={`/rewards/${p.id}`} className={inStock ? "prize-card" : "prize-card sold-out"}>
                    <div className="prize-card-media">
                      <PrizeImage src={urls.get(p.images[0]?.id ?? "")} alt={p.images[0]?.alt ?? ""} type={p.type} />
                      <span className="prize-tag">{CATEGORY_LABELS[p.category]}</span>
                      {p.isExample ? <span className="prize-tag example">Example</span> : null}
                      {isSaleActive(p) ? <span className="prize-tag sale">Sale</span> : null}
                    </div>
                    <div className="prize-card-body">
                      <h2>{p.name}</h2>
                      {p.brand ? <p className="muted small">{p.brand}</p> : null}
                      <p className="prize-cost">
                        {isSaleActive(p) ? (
                          <SalePrice prize={p} />
                        ) : (
                          <>
                            {several ? <span className="muted">from </span> : null}
                            <strong>{cost.toLocaleString("en-US")}</strong> pts
                          </>
                        )}
                      </p>
                      <p className="prize-status small">
                        {!inStock ? (
                          <span className="pill warn">Out of stock</span>
                        ) : me && short <= 0 ? (
                          <span className="affordable">✓ You can redeem this</span>
                        ) : me ? (
                          <span className="muted">{short.toLocaleString("en-US")} more points to go</span>
                        ) : null}
                      </p>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </main>
    </>
  );
}
