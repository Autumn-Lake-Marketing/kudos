import Link from "next/link";
import { LinkProgress } from "@/components/LinkProgress";
import { PrizeImage } from "@/components/shop/PrizeImage";
import { SalePrice } from "@/components/shop/SalePrice";
import type { Prize } from "@/lib/domain/types";
import { CATEGORY_LABELS, isInStock, minCost, prizeOptions } from "@/lib/points/catalogue";
import { isSaleActive } from "@/lib/points/premium";
import { PRODUCT_TYPE_LABELS, productTypeOf } from "@/lib/points/product-types";
import { isFeatured } from "@/lib/shop/storefront";

/** What every card on a store page shares. */
export interface RewardCardContext {
  /** Signed picture URLs by image id (store.prizeImageUrls()). */
  urls: Map<string, string>;
  dollarsPerPoint: number;
  now: Date;
  /** Points they can spend; null when the sign-in isn't matched to a teammate (no "can redeem" line). */
  available: number | null;
  /** The rewards that count as new (newPrizeIds()). */
  fresh: ReadonlySet<string>;
  /** Tag each card with its category (on pages that mix categories). */
  showCategory: boolean;
}

/**
 * One reward in the store: the same boxed card everywhere (the home's rows, the category pages,
 * All rewards, Featured and new). A square picture box (the photo or logo sits whole in it, never
 * cropped) with a badge for the kind of product, the brand as an eyebrow (its line kept when there's
 * none), the name (two lines kept), the points ("from" when there are several options; a sale shows
 * SalePrice) and the status at the bottom, so every card in a row is the same size. Members see only what's in `prizes`: no cost, supplier
 * or buy link exists on a Prize.
 */
export function RewardCard({ prize: p, ctx, heading, priority }: { priority?: boolean; prize: Prize; ctx: RewardCardContext; heading: "h2" | "h3" }) {
  const Title = heading;
  const cost = minCost(p, ctx.dollarsPerPoint, ctx.now) ?? 0;
  const inStock = isInStock(p);
  const options = prizeOptions(p, ctx.dollarsPerPoint, ctx.now);
  const several = options.length > 1 || options[0]?.kind === "amount";
  const sale = isSaleActive(p, ctx.now);
  const short = ctx.available === null ? null : cost - ctx.available;
  // What it is: its product type (as the filter has it), else its category where categories mix.
  const productType = productTypeOf(p);
  const kind = productType ? PRODUCT_TYPE_LABELS[productType] : ctx.showCategory ? CATEGORY_LABELS[p.category] : null;
  const tags = [
    kind ? { key: "kind", className: "prize-tag", text: kind } : null,
    isFeatured(p) ? { key: "featured", className: "prize-tag featured", text: "Featured" } : null,
    ctx.fresh.has(p.id) ? { key: "new", className: "prize-tag new", text: "New" } : null,
  ].filter((t) => t !== null);
  return (
    <li className="store-item">
      {/* No prefetch: each one would run the whole sign-in check and a prize read, once per card on the page. */}
      <Link href={`/rewards/${p.id}`} prefetch={false} className={inStock ? "store-card" : "store-card sold-out"}>
        <div className="store-card-media">
          <PrizeImage photoId={p.images[0]?.storagePath && !p.images[0].url ? p.images[0].id : undefined} priority={priority} src={ctx.urls.get(p.images[0]?.id ?? "")} alt={p.images[0]?.alt ?? ""} type={p.type} className="store-card-image" />
          {tags.length > 0 ? (
            <span className="store-card-tags">
              {tags.map((t) => (
                <span key={t.key} className={t.className}>
                  {t.text}
                </span>
              ))}
            </span>
          ) : null}
          {p.isExample ? <span className="prize-tag example">Example</span> : null}
          {sale ? <span className="prize-tag sale">Sale</span> : null}
        </div>
        <div className="store-card-body">
          <p className="store-card-brand muted small">{p.brand ?? ""}</p>
          <Title>{p.name}</Title>
          <p className="prize-cost">
            {sale ? (
              <SalePrice prize={p} now={ctx.now} />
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
            ) : short !== null && short <= 0 ? (
              <span className="affordable">✓ You can redeem this</span>
            ) : short !== null ? (
              <span className="muted">{short.toLocaleString("en-US")} more points to go</span>
            ) : null}
          </p>
        </div>
        <LinkProgress />
      </Link>
    </li>
  );
}
