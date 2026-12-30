import { BrandList, StoreMenu, StoreRow } from "@/components/shop/StoreMenu";
import { Chip, FilterChips, MAX_BRAND_CHIPS } from "@/components/shop/StoreFilters";
import { SHOP_SORT_LABELS, type FilterOption, type ShopFilters } from "@/lib/points/catalogue";
import { isStoreType, type StoreType } from "@/lib/points/product-types";
import { activeFilters, brandPills, hiddenFields, homeHref, SORT_PILLS, STORE_HOME } from "@/lib/shop/storefront";

/** What each choice would leave, with the other filters as they are. */
export interface PillBarFacets {
  types: readonly FilterOption<StoreType>[];
  /** Rewards with no type chosen. */
  anyType: number;
  brands: readonly FilterOption[];
  /** Rewards with no brand chosen. */
  anyBrand: number;
}

/**
 * The home's one pill bar, above the grid: Sort (and the points range, In stock and Group by brand), Type
 * and Brand. Every pill is a link to /rewards with that choice; the one that's on is a link that takes it
 * off, and the rest of the choices always stay. On a phone each row scrolls sideways inside itself.
 */
export function StorePillBar({ filters, facets }: { filters: ShopFilters; facets: PillBarFacets }) {
  const href = (patch: Partial<ShopFilters>) => homeHref(filters, patch);
  const sort = filters.sort ?? "featured";
  const sorts = SORT_PILLS.includes(sort) ? SORT_PILLS : [...SORT_PILLS, sort];
  const brand = filters.brand ?? null;
  const range = activeFilters(filters).find((f) => f.key === "points");
  const brandChip = (o: FilterOption) => <Chip key={o.value} href={href({ brand: o.value === brand ? null : o.value })} on={o.value === brand} label={o.label} count={o.count} />;
  const pills = brandPills(facets.brands, brand);
  const everyBrand = facets.brands.map(brandChip);
  return (
    <div className="store-pillbar">
      <nav className="store-facet" aria-label="Sort and more filters">
        <span className="store-facet-label" aria-hidden="true">
          Sort
        </span>
        <div className="store-facet-line">
          <StoreRow className="store-facet-chips" chosen={sort}>
            {sorts.map((s) => (
              <Chip key={s} href={href({ sort: s === sort ? "featured" : s })} on={s === sort} label={SHOP_SORT_LABELS[s]} />
            ))}
            <span className="store-facet-gap" aria-hidden="true" />
            <Chip href={href({ inStockOnly: !filters.inStockOnly })} on={filters.inStockOnly} label="In stock" />
            <Chip href={href({ byBrand: !filters.byBrand })} on={filters.byBrand === true} label="Group by brand" />
          </StoreRow>
          {/* Keyed on the range, so it closes and shows the new one after Apply or a pill. */}
          <StoreMenu key={range?.label ?? ""} label="Points range" short="Range" selected={range !== undefined}>
            <form className="store-range" method="get" action={STORE_HOME} aria-label="Points range">
              {hiddenFields(homeHref(filters), ["min", "max"]).map(([name, value]) => (
                <input key={name} type="hidden" name={name} value={value} />
              ))}
              <label className="field inline">
                <span>From</span>
                <input type="number" name="min" min={0} step={1} inputMode="numeric" defaultValue={filters.minPoints ?? ""} placeholder="0" />
              </label>
              <label className="field inline">
                <span>to</span>
                <input type="number" name="max" min={0} step={1} inputMode="numeric" defaultValue={filters.maxPoints ?? ""} placeholder="Any" />
              </label>
              <button type="submit" className="button primary small">
                Apply
              </button>
            </form>
          </StoreMenu>
        </div>
      </nav>
      {facets.types.length > 0 ? (
        <FilterChips
          label="Type"
          allLabel="All types"
          total={facets.anyType}
          options={facets.types}
          chosen={filters.productType ?? null}
          hrefFor={(value) => href({ productType: isStoreType(value) ? value : null })}
        />
      ) : null}
      {facets.brands.length > 0 ? (
        <nav className="store-facet" aria-label="Filter by brand">
          <span className="store-facet-label" aria-hidden="true">
            Brand
          </span>
          <div className="store-facet-line">
            <StoreRow className="store-facet-chips" chosen={brand ?? ""}>
              <Chip href={href({ brand: null })} on={brand === null} label="All brands" count={facets.anyBrand} />
              {pills.map(brandChip)}
            </StoreRow>
            {facets.brands.length > pills.length ? (
              <StoreMenu key={brand ?? ""} label="More brands" short="More">
                {facets.brands.length > MAX_BRAND_CHIPS ? <BrandList names={facets.brands.map((o) => o.label)}>{everyBrand}</BrandList> : <div className="store-menu-chips">{everyBrand}</div>}
              </StoreMenu>
            ) : null}
          </div>
        </nav>
      ) : null}
    </div>
  );
}
