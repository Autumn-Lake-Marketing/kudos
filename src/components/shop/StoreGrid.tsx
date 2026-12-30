import Link from "next/link";
import { LinkProgress } from "@/components/LinkProgress";
import { RewardCard, type RewardCardContext } from "@/components/shop/RewardCard";
import type { Prize } from "@/lib/domain/types";
import { groupByBrand, type ShopFilters } from "@/lib/points/catalogue";
import { activeFilters, CLEAR_FILTERS } from "@/lib/shop/storefront";

/** An id for a brand heading. */
const slug = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "brand";
/** Cards whose pictures load first (a wide screen's first row). */
const FIRST_ROW = 4;

/**
 * The store's grid of same-size cards, in the order it's given: one grid, or a section per brand when
 * they're grouped. `heading` is the cards' own level in the ungrouped grid.
 */
export function StoreGrid({ prizes, byBrand, ctx, heading }: { prizes: readonly Prize[]; byBrand: boolean; ctx: RewardCardContext; heading: "h2" | "h3" }) {
  if (!byBrand) {
    return (
      <ul className="store-grid">
        {prizes.map((p, i) => (
          <RewardCard key={p.id} prize={p} ctx={ctx} priority={i < FIRST_ROW} heading={heading} />
        ))}
      </ul>
    );
  }
  const sections = groupByBrand(prizes);
  const first = new Set(sections.flatMap((section) => section.prizes).slice(0, FIRST_ROW));
  return sections.map((section) => (
    <section key={section.brand ?? "more"} className="brand-section" aria-labelledby={`brand-${slug(section.label)}`}>
      <h2 className="brand-heading" id={`brand-${slug(section.label)}`}>
        {section.label} <span className="muted small">{section.count}</span>
      </h2>
      <ul className="store-grid">
        {section.prizes.map((p) => (
          <RewardCard key={p.id} prize={p} ctx={ctx} priority={first.has(p)} heading="h3" />
        ))}
      </ul>
    </section>
  ));
}

/** Nothing matches: why, and one tap to take every filter off. `nothingHere` shows when no filter is on. */
export function StoreEmpty({ filters, clearHref, nothingHere }: { filters: ShopFilters; clearHref: (filters: ShopFilters, patch: Partial<ShopFilters>) => string; nothingHere: React.ReactNode }) {
  if (activeFilters(filters).length === 0) return <p className="card muted empty">{nothingHere}</p>;
  return (
    <div className="card empty store-empty">
      <p className="muted">
        {filters.query ? `Nothing matches “${filters.query}”. Try another word or clear the search.` : "Nothing matches these filters. Take one off above, or clear them all."}
      </p>
      <Link href={clearHref(filters, CLEAR_FILTERS)} prefetch={false} scroll={false} className="button secondary small">
        Clear all filters
        <LinkProgress />
      </Link>
    </div>
  );
}
