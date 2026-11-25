import { SalePrice } from "@/components/shop/SalePrice";
import { isSaleActive } from "@/lib/points/premium";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Header } from "@/components/Header";
import { PrizeImage } from "@/components/shop/PrizeImage";
import { activeVariants, CATEGORY_LABELS, isVisibleInShop, prizeOptions, requiresShipping, TYPE_LABELS } from "@/lib/points/catalogue";
import { amountHint, amountRange, maxClaim, maxClaimHint, shortOfMinText } from "@/lib/points/amounts";
import { balanceOf } from "@/lib/points/math";
import { getShopContext } from "@/lib/shop/context";

export const dynamic = "force-dynamic";

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function PrizePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { user, store, me, isAdmin, config } = await getShopContext(`/prizes/${id}`);
  if (!config.pointsEnabled) notFound();
  const prize = await store.getPrize(id);
  if (!prize || !isVisibleInShop(prize)) notFound();

  const query = await searchParams;
  const [urls, own] = await Promise.all([store.prizeImageUrls(prize.images), me ? store.listLedger({ personId: me.id }) : Promise.resolve([])]);
  const available = me ? balanceOf(own, me.id).available : 0;
  const imageIndex = Math.min(Math.max(Number.parseInt(first(query.image) ?? "0", 10) || 0, 0), Math.max(prize.images.length - 1, 0));
  const main = prize.images[imageIndex];
  const options = prizeOptions(prize, config.dollarsPerPoint);
  const single = options.length === 1 && options[0]!.kind === "single" ? options[0]! : null;
  // Any-amount gift cards: the amount is typed at checkout.
  const range = amountRange(prize);
  const claim = range && me ? maxClaim(range, available, config.dollarsPerPoint) : null;
  const preselected = first(query.option);
  const canAfford = (cost: number) => cost <= available;
  const anyAffordable = options.some((o) => (o.stock === null || o.stock > 0) && canAfford(o.pointCost));

  // Apparel: one row of sizes per color.
  const colors = [...new Set(activeVariants(prize).map((v) => v.color))];

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} points={config} />
      <main className="page">
        <nav className="breadcrumb" aria-label="Breadcrumb">
          <Link href="/prizes">Prizes</Link> <span aria-hidden="true">/</span>{" "}
          <Link href={`/prizes?category=${prize.category}`}>{CATEGORY_LABELS[prize.category]}</Link>
        </nav>

        <div className="prize-detail">
          <div className="gallery">
            <div className="gallery-main">
              <PrizeImage src={urls.get(main?.id ?? "")} alt={main?.alt ?? prize.name} type={prize.type} />
            </div>
            {prize.images.length > 1 ? (
              <ul className="gallery-thumbs" aria-label="More photos">
                {prize.images.map((img, i) => (
                  <li key={img.id}>
                    <Link
                      href={`/prizes/${prize.id}?image=${i}${preselected ? `&option=${encodeURIComponent(preselected)}` : ""}`}
                      className={i === imageIndex ? "thumb selected" : "thumb"}
                      aria-label={`Photo ${i + 1}${img.alt ? `: ${img.alt}` : ""}`}
                      aria-current={i === imageIndex ? "true" : undefined}
                    >
                      <PrizeImage src={urls.get(img.id)} alt="" type={prize.type} />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <div className="prize-info">
            <p className="eyebrow">
              {TYPE_LABELS[prize.type]}
              {prize.isExample ? <span className="pill warn">Example prize</span> : null}
            </p>
            <h1>{prize.name}</h1>
            {prize.brand ? <p className="muted">{prize.type === "donation" ? `Donation to ${prize.brand}` : prize.brand}</p> : null}
            {prize.description ? <p className="prize-description">{prize.description}</p> : null}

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
              ) : single ? (
                <p className="prize-price">
                  {isSaleActive(prize) ? <SalePrice prize={prize} unit="points" /> : <><strong>{single.pointCost.toLocaleString("en-US")}</strong> points</>}
                  {single.stock !== null ? <span className="muted small"> · {single.stock > 0 ? `${single.stock} left` : "out of stock"}</span> : null}
                </p>
              ) : prize.type === "gift_card" ? (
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
              ) : !anyAffordable ? (
                <p className="muted small">
                  You have {available.toLocaleString("en-US")} points.{" "}
                  {claim && !claim.ok ? shortOfMinText(claim.pointsNeeded) : "Keep collecting kudos points to redeem this one."}
                </p>
              ) : null}
              <button type="submit" className="button primary wide" disabled={!me || !anyAffordable}>
                Continue to checkout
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
