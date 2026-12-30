import Link from "next/link";
import { LinkProgress } from "@/components/LinkProgress";
import { StoreRow } from "@/components/shop/StoreMenu";
import type { FilterOption, ShopFilters } from "@/lib/points/catalogue";
import { activeFilters, CLEAR_FILTERS, rewardCount, storeHref } from "@/lib/shop/storefront";

/** More brands than this and the row of chips becomes a menu that opens in place. */
export const MAX_BRAND_CHIPS = 12;

interface FacetProps {
  /** What it filters by: "Type", "Brand". */
  label: string;
  /** The first choice: "All types", "All brands". */
  allLabel: string;
  /** Rewards with this filter off (and every other one as it is). */
  total: number;
  options: readonly FilterOption[];
  /** The choice that's on, or null. */
  chosen: string | null;
  /** The page with this choice (null = off); every other filter stays. */
  hrefFor: (value: string | null) => string;
}

/**
 * One choice as a link: one click filters, a click on the one that's on takes it off (`href` says where
 * either goes), and it works without JavaScript. The page stays where it is, so the pills don't jump away.
 */
export function Chip({ href, on, label, count }: { href: string; on: boolean; label: string; count?: number }) {
  return (
    <Link href={href} prefetch={false} scroll={false} className={on ? "chip selected" : "chip"} aria-current={on ? "true" : undefined}>
      {label}
      {count === undefined ? null : (
        <>
          {" "}
          <span>{count.toLocaleString("en-US")}</span>
        </>
      )}
      <LinkProgress />
    </Link>
  );
}

function Choices({ allLabel, total, options, chosen, hrefFor }: Omit<FacetProps, "label">) {
  return [{ value: null, label: allLabel, count: total }, ...options].map((o) => (
    <Chip key={o.value ?? ""} href={hrefFor(o.value === chosen ? null : o.value)} on={o.value === chosen} label={o.label} count={o.count} />
  ));
}

/** One row of filter chips (on a phone it scrolls sideways inside itself). */
export function FilterChips({ label, ...choices }: FacetProps) {
  return (
    <nav className="store-facet" aria-label={`Filter by ${label.toLowerCase()}`}>
      <span className="store-facet-label" aria-hidden="true">
        {label}
      </span>
      <StoreRow className="store-facet-chips" chosen={choices.chosen ?? ""}>
        <Choices {...choices} />
      </StoreRow>
    </nav>
  );
}

/** The brands: chips while there are a few, a menu that opens in place when the list is long. */
export function BrandFilter(props: FacetProps) {
  if (props.options.length <= MAX_BRAND_CHIPS) return <FilterChips {...props} />;
  const { label, ...choices } = props;
  return (
    <nav className="store-facet" aria-label={`Filter by ${label.toLowerCase()}`}>
      <span className="store-facet-label" aria-hidden="true">
        {label}
      </span>
      {/* Keyed on the choice, so it closes once a brand is picked. */}
      <details className="store-brand-menu" key={choices.chosen ?? ""}>
        <summary className={choices.chosen ? "chip selected" : "chip"}>
          {choices.chosen ?? choices.allLabel} <span>{choices.chosen ? (choices.options.find((o) => o.value === choices.chosen)?.count ?? 0) : choices.total}</span>
        </summary>
        <div className="store-brand-panel">
          <Choices {...choices} />
        </div>
      </details>
    </nav>
  );
}

/** Above the grid: how many rewards the filters leave, a pill per filter (one click takes it off) and Clear all. */
export function StoreResults({ count, filters, hrefFor = storeHref }: { count: number; filters: ShopFilters; hrefFor?: (filters: ShopFilters, patch?: Partial<ShopFilters>) => string }) {
  const active = activeFilters(filters);
  return (
    <div className="store-results">
      <p className="store-result-count" role="status">
        {rewardCount(count)}
      </p>
      {active.length > 0 ? (
        <ul className="store-pills" aria-label="Active filters">
          {active.map((f) => (
            <li key={f.key}>
              <Link href={hrefFor(filters, f.without)} prefetch={false} scroll={false} className="store-pill" aria-label={`Remove filter: ${f.label}`}>
                {f.label}
                <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M2 2l8 8M10 2l-8 8" />
                </svg>
                <LinkProgress />
              </Link>
            </li>
          ))}
          <li>
            <Link href={hrefFor(filters, CLEAR_FILTERS)} prefetch={false} scroll={false} className="store-clear">
              Clear all
              <LinkProgress />
            </Link>
          </li>
        </ul>
      ) : null}
    </div>
  );
}
