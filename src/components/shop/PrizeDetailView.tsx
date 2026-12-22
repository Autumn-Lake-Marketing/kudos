import Link from "next/link";
import { notFound } from "next/navigation";
import { Header } from "@/components/Header";
import { GalleryKeys } from "@/components/shop/GalleryKeys";
import { PrizeDescription } from "@/components/shop/PrizeDescription";
import { PrizeImage } from "@/components/shop/PrizeImage";
import { SalePrice } from "@/components/shop/SalePrice";
import { appTimezone } from "@/lib/config";
import { formatDate } from "@/lib/format";
import { amountHint, amountRange, maxClaim, maxClaimHint, rateRuleText, shortOfMinText } from "@/lib/points/amounts";
import { activeVariants, CATEGORY_LABELS, isVisibleInShop, minCost, prizeOptions, requiresShipping, TYPE_LABELS } from "@/lib/points/catalogue";
import { isSaleActive } from "@/lib/points/premium";
import { MAX_IMAGES_PER_PRIZE } from "@/lib/points/prize-photos";
import { getShopPage } from "@/lib/shop/context";
import { categoryPath } from "@/lib/shop/storefront";

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The product page's own address with a photo (and the picked option) in the query. */
function photoHref(prizeId: string, image: number, option: string | undefined): string {
  const params = new URLSearchParams();
  if (image > 0) params.set("image", String(image));
  if (option) params.set("option", option);
  const query = params.toString();
  return `/rewards/${prizeId}${query ? `?${query}` : ""}`;
}

/**
 * A reward's own page (/rewards/[id]; /prizes/[id] redirects here): the photo gallery on the
 * left (up to 6, `?image=i`, previous / next links and the arrow keys), and on the right the
 * brand, name, points (a sale shows the regular points struck through, the sale points and when
 * it ends), the description and highlights, and Redeem.
 *
 * Members only ever see what's in `prizes` and `prize_images` (their RLS policies hide drafts and
 * hidden gifts). Buying details live in the admin-only `prize_sourcing` table and are never read
 * here: no cost, buy link, supplier, price check or markup can reach this page.
 */
export async function PrizeDetailView({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { user, store, me, isAdmin, config, data: prize, available: points } = await getShopPage(`/rewards/${id}`, (s) => s.getPrize(id));
  if (!config.pointsEnabled) notFound();
  if (!prize || !isVisibleInShop(prize)) notFound();

  const query = await searchParams;
  const images = prize.images.slice(0, MAX_IMAGES_PER_PRIZE);
  const urls = await store.prizeImageUrls(images);
  const available = points ?? 0;
  const last = Math.max(images.length - 1, 0);
  const imageIndex = Math.min(Math.max(Number.parseInt(first(query.image) ?? "0", 10) || 0, 0), last);
  const main = images[imageIndex];
  const now = new Date();
  const options = prizeOptions(prize, config.dollarsPerPoint, now);
  const single = options.length === 1 && options[0]!.kind === "single" ? options[0]! : null;
  // Any-amount gift cards: the amount is typed at checkout.
  const range = amountRange(prize);
  const claim = range && me ? maxClaim(range, available, config.dollarsPerPoint) : null;
  const preselected = first(query.option);
  const canAfford = (cost: number) => cost <= available;
  const inStock = options.some((o) => o.stock === null || o.stock > 0);
  const anyAffordable = options.some((o) => (o.stock === null || o.stock > 0) && canAfford(o.pointCost));
  const cheapest = minCost(prize, config.dollarsPerPoint, now) ?? 0;
  const sale = isSaleActive(prize, now);
  const rate = rateRuleText(config.dollarsPerPoint);

  // Apparel: one row of sizes per color.
  const colors = [...new Set(activeVariants(prize).map((v) => v.color))];

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} points={config} />
      <main className="page">
        <nav className="breadcrumb" aria-label="Breadcrumb">
          <Link href="/rewards" prefetch={false}>
            Rewards
          </Link>{" "}
          <span aria-hidden="true">/</span>{" "}
          <Link href={categoryPath(prize.category)} prefetch={false}>
            {CATEGORY_LABELS[prize.category]}
          </Link>
        </nav>

        <div className="prize-detail">
          <div className="gallery" aria-label="Photos" role="group">
            <div className="gallery-main">
              <PrizeImage src={urls.get(main?.id ?? "")} alt={main?.alt || prize.name} type={prize.type} />
              {images.length > 1 ? (
                <>
                  <Link
                    href={photoHref(prize.id, imageIndex === 0 ? last : imageIndex - 1, preselected)}
                    className="gallery-arrow prev"
                    aria-label="Previous photo"
                    data-gallery="prev"
                    prefetch={false}
                    scroll={false}
                    replace
                  >
                    <span aria-hidden="true">‹</span>
                  </Link>
                  <Link
                    href={photoHref(prize.id, imageIndex === last ? 0 : imageIndex + 1, preselected)}
                    className="gallery-arrow next"
                    aria-label="Next photo"
                    data-gallery="next"
                    prefetch={false}
                    scroll={false}
                    replace
                  >
                    <span aria-hidden="true">›</span>
                  </Link>
                  <span className="gallery-count small">
                    {imageIndex + 1} / {images.length}
                  </span>
                </>
              ) : null}
            </div>
            {images.length > 1 ? (
              <>
                <ul className="gallery-thumbs" aria-label="More photos">
                  {images.map((img, i) => (
                    <li key={img.id}>
                      <Link
                        href={photoHref(prize.id, i, preselected)}
                        className={i === imageIndex ? "thumb selected" : "thumb"}
                        aria-label={`Photo ${i + 1}${img.alt ? `: ${img.alt}` : ""}`}
                        aria-current={i === imageIndex ? "true" : undefined}
                        prefetch={false}
                        scroll={false}
                        replace
                      >
                        <PrizeImage src={urls.get(img.id)} alt="" type={prize.type} />
                      </Link>
                    </li>
                  ))}
                </ul>
                <GalleryKeys />
              </>
            ) : null}
          </div>

          <div className="prize-info">
            <p className="eyebrow">
              {prize.brand ? (prize.type === "donation" ? `Donation to ${prize.brand}` : prize.brand) : TYPE_LABELS[prize.type]}
              {prize.isExample ? <span className="pill warn">Example prize</span> : null}
            </p>
            <h1>{prize.name}</h1>
            <p className="muted small">{TYPE_LABELS[prize.type]}</p>

            {single ? (
              <div className="prize-price-block">
                <p className="prize-price">
                  {sale ? <SalePrice prize={prize} unit="points" now={now} /> : <><strong>{single.pointCost.toLocaleString("en-US")}</strong> points</>}
                  {single.stock !== null ? <span className="muted small"> · {single.stock > 0 ? `${single.stock} left` : "out of stock"}</span> : null}
                </p>
                {sale && prize.saleEndsAt ? <p className="sale-ends small">Sale ends {formatDate(prize.saleEndsAt, appTimezone())}</p> : null}
                {rate ? <p className="muted small">{rate}</p> : null}
              </div>
            ) : null}

            <PrizeDescription text={prize.description} />

            <form method="get" action={`/prizes/${prize.id}/checkout`} className="option-form">
              {range ? (
                <div>
                  <p className="prize-price">
                    Any amount from <strong>{options[0]!.label}</strong>
                    {options[0]!.pointCost > 0 ? <span className="muted small"> · from {options[0]!.pointCost.toLocaleString("en-US")} points</span> : null}
                  </p>
                  {claim?.ok ? <p className="claim-max">{maxClaimHint(range, claim)}</p> : null}
                  <p className="muted small">{amountHint(range, config.dollarsPerPoint)} You&apos;ll type the amount on the next step.</p>
                </div>
              ) : single ? null : prize.type === "gift_card" ? (
                <fieldset>
                  <legend>Choose an amount</legend>
                  <div className="option-pills">
                    {options.map((o, i) => (
                      <label key={o.id} className="option-pill">
                        <input type="radio" name="option" value={o.id!} required defaultChecked={preselected ? preselected === o.id : i === 0} />
                        <span>
                          <strong>{o.label}</strong>
                          <small>{o.pointCost.toLocaleString("en-US")} pts</small>
                        </span>
                      </label>
                    ))}
                  </div>
                  {rate ? <p className="muted small">{rate}</p> : null}
                </fieldset>
              ) : (
                <fieldset>
                  <legend>Choose a size and color · {(prize.pointCost ?? 0).toLocaleString("en-US")} points</legend>
                  {colors.map((color) => (
                    <div key={color} className="variant-row">
                      <span className="variant-color">{color}</span>
                      <div className="option-pills">
                        {activeVariants(prize)
                          .filter((v) => v.color === color)
                          .map((v) => (
                            <label key={v.id} className={v.stock > 0 ? "option-pill" : "option-pill out"}>
                              <input
                                type="radio"
                                name="option"
                                value={v.id}
                                required
                                disabled={v.stock <= 0}
                                defaultChecked={preselected === v.id}
                                aria-label={`${v.size}, ${v.color}${v.stock > 0 ? "" : ", out of stock"}`}
                              />
                              <span>
                                <strong>{v.size}</strong>
                                <small>{v.stock > 0 ? (v.stock <= 3 ? `${v.stock} left` : "In stock") : "Sold out"}</small>
                              </span>
                            </label>
                          ))}
                      </div>
                    </div>
                  ))}
                </fieldset>
              )}

              {!me ? (
                <p className="muted small">Your sign-in isn&apos;t linked to a teammate, so you can&apos;t redeem.</p>
              ) : !inStock ? (
                <p className="prize-status small">
                  <span className="pill warn">Out of stock</span>
                </p>
              ) : !anyAffordable ? (
                <p className="prize-status small">
                  <span className="muted">
                    {claim && !claim.ok ? shortOfMinText(claim.pointsNeeded) : `${Math.max(cheapest - available, 0).toLocaleString("en-US")} more points to go`}
                  </span>{" "}
                  <span className="muted">(you have {available.toLocaleString("en-US")} points)</span>
                </p>
              ) : (
                <p className="prize-status small">
                  <span className="affordable">✓ You can redeem this</span>
                </p>
              )}
              <button type="submit" className="button primary wide" disabled={!me || !anyAffordable}>
                Redeem
              </button>
              <p className="muted small">
                {requiresShipping(prize)
                  ? "We'll ask where to ship it on the next step."
                  : prize.type === "gift_card"
                    ? "Your gift card arrives in Slack and on this site once it's ordered."
                    : "An admin confirms it with you after you request it."}
              </p>
            </form>
          </div>
        </div>
      </main>
    </>
  );
}
