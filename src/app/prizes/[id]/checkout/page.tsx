import type { Metadata } from "next";
import { SalePrice } from "@/components/shop/SalePrice";
import { isSaleActive } from "@/lib/points/premium";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Header } from "@/components/Header";
import { CheckoutForm } from "@/components/shop/CheckoutForm";
import { PrizeImage } from "@/components/shop/PrizeImage";
import { amountRange, questionsOf } from "@/lib/points/amounts";
import { findOption, isVisibleInShop, requiresShipping, SHIPPING_FIELDS } from "@/lib/points/catalogue";
import { balanceOf } from "@/lib/points/math";
import { getShopContext } from "@/lib/shop/context";
import { requestRedemptionAction } from "../../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Checkout" };

export default async function CheckoutPage({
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

  const raw = (await searchParams).option;
  const optionId = (Array.isArray(raw) ? raw[0] : raw) || null;
  // Any-amount gift cards: no option to pick; the amount is typed here.
  const range = amountRange(prize);
  const option = range ? null : findOption(prize, optionId);
  // Missing or stale option: back to the detail page to pick one.
  if (!range && !option) redirect(`/rewards/${prize.id}`);
  const questions = questionsOf(prize);

  const [urls, own, mine] = await Promise.all([
    store.prizeImageUrls(prize.images.slice(0, 1)),
    me ? store.listLedger({ personId: me.id }) : Promise.resolve([]),
    me && requiresShipping(prize) ? store.listRedemptions({ personId: me.id, limit: 20 }) : Promise.resolve([]),
  ]);
  // Their last address (their own requests only), so they don't type it again.
  const lastAddress = mine.find((r) => r.shipping)?.shipping ?? null;
  const available = me ? balanceOf(own, me.id).available : 0;
  const cost = option?.pointCost ?? 0;
  const after = available - cost;
  const physical = requiresShipping(prize);
  const outOfStock = option !== null && option.stock !== null && option.stock <= 0;
  const blocked = !me || (option !== null && after < 0) || outOfStock;

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} points={config} />
      <main className="page">
        <nav className="breadcrumb" aria-label="Breadcrumb">
          <Link href="/rewards">Rewards</Link> <span aria-hidden="true">/</span>{" "}
          <Link href={`/rewards/${prize.id}${option?.id ? `?option=${option.id}` : ""}`}>{prize.name}</Link> <span aria-hidden="true">/</span>{" "}
          Checkout
        </nav>
        <h1>Checkout</h1>

        <div className="checkout">
          <section className="card checkout-main">
            <CheckoutForm
              action={requestRedemptionAction}
              submitLabel={`Request it for ${cost.toLocaleString("en-US")} points`}
              disabled={blocked}
              amount={range ? { ...range, dollarsPerPoint: config.dollarsPerPoint, available } : undefined}
            >
              <input type="hidden" name="prizeId" value={prize.id} />
              {/* One key per checkout page: sending this form twice makes one redemption. */}
              <input type="hidden" name="requestKey" value={randomUUID()} />
              {option?.id ? <input type="hidden" name="optionId" value={option.id} /> : null}
              {questions.length > 0 ? (
                <fieldset className="question-fields">
                  <legend>
                    <h2>A few details</h2>
                  </legend>
                  {questions.map((q, i) => (
                    <label key={q.label} className="field">
                      <span>
                        {q.label}
                        {q.required ? "" : " (optional)"}
                      </span>
                      {q.choices.length > 0 ? (
                        <select name={`answer.${i}`} required={q.required} defaultValue="">
                          <option value="" disabled={q.required}>
                            {q.required ? "Pick one" : "No preference"}
                          </option>
                          {q.choices.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input name={`answer.${i}`} required={q.required} maxLength={200} />
                      )}
                    </label>
                  ))}
                </fieldset>
              ) : null}
              {physical ? (
                <fieldset className="address-fields">
                  <legend>
                    <h2>Shipping address</h2>
                  </legend>
                  <p className="muted small">
                    Only you and the admins who send it can see this.{lastAddress ? " We filled in the address you used last time; change it if it's moved." : ""}
                  </p>
                  <div className="address-grid">
                    {SHIPPING_FIELDS.map((f) => (
                      <label key={f.key} className={`field ${f.key === "line1" || f.key === "line2" || f.key === "name" ? "full" : ""}`}>
                        <span>{f.label}</span>
                        <input
                          name={f.key}
                          required={f.required}
                          maxLength={f.max}
                          autoComplete={f.autoComplete}
                          type={f.key === "phone" ? "tel" : "text"}
                          defaultValue={lastAddress ? (lastAddress[f.key] ?? "") : f.key === "name" ? (me?.realName ?? me?.displayName ?? "") : ""}
                        />
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : (
                <div>
                  <h2>Delivery</h2>
                  <p className="muted">
                    {prize.type === "gift_card"
                      ? "Digital: once it's ordered, your gift card code shows up in a Slack DM and on your request page."
                      : prize.type === "donation"
                        ? `We make the donation${prize.brand ? ` to ${prize.brand}` : ""} for you and let you know when it's done.`
                        : "An admin will reach out to set it up with you."}
                  </p>
                </div>
              )}
              <div className="next-steps">
                <h3>What happens next</h3>
                <ol>
                  <li>We hold {range ? "the points" : `${cost.toLocaleString("en-US")} points`} from your balance right away.</li>
                  <li>An admin approves and orders it. You get a Slack DM at every step{physical ? ", including the tracking link" : ""}.</li>
                  <li>If it&apos;s declined, the held points go straight back to your balance.</li>
                </ol>
              </div>
            </CheckoutForm>
          </section>

          <aside className="card order-summary" aria-label="Order summary">
            <h2>Order summary</h2>
            <div className="summary-item">
              <PrizeImage src={urls.get(prize.images[0]?.id ?? "")} alt="" type={prize.type} className="thumb-image" />
              <div>
                <strong>{prize.name}</strong>
                {isSaleActive(prize) ? <p className="small"><SalePrice prize={prize} /></p> : null}
                {option?.label ? <p className="muted small">{option.label}</p> : range ? <p className="muted small">The amount you choose</p> : null}
              </div>
            </div>
            <dl className="summary-lines">
              <div>
                <dt>Your balance</dt>
                <dd>{available.toLocaleString("en-US")} pts</dd>
              </div>
              {option ? (
                <>
                  <div>
                    <dt>This prize</dt>
                    <dd>−{cost.toLocaleString("en-US")} pts</dd>
                  </div>
                  <div className="total">
                    <dt>Left after</dt>
                    <dd className={after < 0 ? "error" : undefined}>{after.toLocaleString("en-US")} pts</dd>
                  </div>
                </>
              ) : null}
            </dl>
            {option && after < 0 ? <p className="result error">You need {(-after).toLocaleString("en-US")} more points for this one.</p> : null}
            {outOfStock ? <p className="result error">This option is out of stock.</p> : null}
            {!me ? <p className="result error">Your sign-in isn&apos;t linked to a teammate.</p> : null}
          </aside>
        </div>
      </main>
    </>
  );
}
