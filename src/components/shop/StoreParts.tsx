import Link from "next/link";
import { LinkProgress } from "@/components/LinkProgress";
import { RollingNumber } from "@/components/RollingNumber";
import type { PrizeCategory } from "@/lib/domain/types";
import { balanceParts, STORE_HOME } from "@/lib/shop/storefront";

/** "Rewards / Gift cards": back to the store home. */
export function StoreBreadcrumb({ current }: { current: string }) {
  return (
    <nav className="breadcrumb" aria-label="Breadcrumb">
      <Link href={STORE_HOME} prefetch={false}>
        Rewards
        <LinkProgress />
      </Link> <span aria-hidden="true">/</span> <span aria-current="page">{current}</span>
    </nav>
  );
}

/**
 * Their balance, in points only ("1,250 points"): the store's header never shows what points are
 * worth in dollars (Avi's rule; gift cards keep their dollar amounts on their own cards and pages).
 */
export function StoreBalance({ points, compact = false }: { points: number; compact?: boolean }) {
  const [count, ...unit] = balanceParts(points, 0).points.split(" ");
  return (
    <p className={compact ? "store-balance compact" : "store-balance"}>
      <span className="store-balance-label">Your balance</span>{" "}
      <span className="store-balance-value">
        <strong>
          <RollingNumber text={count!} />
        </strong> {unit.join(" ")}
      </span>
    </p>
  );
}

/** Shown when the sign-in isn't matched to a teammate: they can browse but not redeem. */
export function NoTeammateNotice() {
  return <div className="notice">We couldn&apos;t match your sign-in email to a teammate, so you can browse but not redeem.</div>;
}

/**
 * A category's own line art, for a tile with no pictures yet (our own drawings: a card, a gift box,
 * a shirt, a ticket, a heart in a hand). Decorative.
 */
export function CategoryArt({ category }: { category: PrizeCategory }) {
  const paths: Record<PrizeCategory, React.ReactNode> = {
    gift_cards: (
      <>
        <rect x="8" y="16" width="48" height="32" rx="5" />
        <path d="M8 26h48" />
        <path d="M16 39h12" />
        <path d="M44 16v32" />
      </>
    ),
    premium_gifts: (
      <>
        <rect x="11" y="26" width="42" height="26" rx="3" />
        <rect x="8" y="18" width="48" height="9" rx="2" />
        <path d="M32 18v34" />
        <path d="M32 18c-4-8-14-9-14-3 0 4 8 3 14 3zM32 18c4-8 14-9 14-3 0 4-8 3-14 3z" />
      </>
    ),
    apparel: <path d="M24 12l-12 6-6 12 9 4 3-5v23h28V29l3 5 9-4-6-12-12-6c-1 4-4 6-8 6s-7-2-8-6z" />,
    experiences: (
      <>
        <path d="M10 20h44v8a5 5 0 0 0 0 8v8H10v-8a5 5 0 0 0 0-8z" />
        <path d="M40 20v24" strokeDasharray="3 3" />
        <path d="M22 28l2.5 5 5.5.5-4 4 1 5.5-5-2.5-5 2.5 1-5.5-4-4 5.5-.5z" />
      </>
    ),
    give_back: (
      <>
        <path d="M32 30c-3-5-12-5-12 2 0 6 12 12 12 12s12-6 12-12c0-7-9-7-12-2z" />
        <path d="M8 48h10l10 4h14l12-8c2-1.5 0-4.5-2.5-3.5L42 44H30" />
      </>
    ),
  };
  return (
    <svg className="store-tile-art" viewBox="0 0 64 64" width="64" height="64" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {paths[category]}
    </svg>
  );
}
