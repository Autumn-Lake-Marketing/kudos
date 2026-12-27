import type { Metadata } from "next";
import { SalePrice } from "@/components/shop/SalePrice";
import { isSaleActive } from "@/lib/points/premium";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Header } from "@/components/Header";
import { DeliveryForm } from "@/components/address/DeliveryForm";
import { CheckoutForm } from "@/components/shop/CheckoutForm";
import { PrizeImage } from "@/components/shop/PrizeImage";
import { emptyDelivery } from "@/lib/address/delivery";
import { deliveryPrefill, PREFILL_TEXT } from "@/lib/address/mine";
import { amountRange, questionsOf } from "@/lib/points/amounts";
import { findOption, isVisibleInShop, requiresShipping } from "@/lib/points/catalogue";
import { getShopPage } from "@/lib/shop/context";
import { requestRedemptionAction, reviewDeliveryAction } from "../../actions";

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
  const { user, store, me, isAdmin, sidebar, config, data: prize, available: points } = await getShopPage(`/prizes/${id}`, (s) => s.getPrize(id));
  if (!config.pointsEnabled) notFound();
  if (!prize || !isVisibleInShop(prize)) notFound();

  const raw = (await searchParams).option;
  const optionId = (Array.isArray(raw) ? raw[0] : raw) || null;
  // Any-amount gift cards: no option to pick; the amount is typed here.
  const range = amountRange(prize);
  const option = range ? null : findOption(prize, optionId);
  // Missing or stale option: back to the detail page to pick one.
  if (!range && !option) redirect(`/rewards/${prize.id}`);
  const questions = questionsOf(prize);

  const [urls, prefill] = await Promise.all([
    store.prizeImageUrls(prize.images.slice(0, 1)),
    // Their saved address (or their last order's), so they don't type it again.
    me && requiresShipping(prize) ? deliveryPrefill(store, me) : Promise.resolve(null),
  ]);
  const available = points ?? 0;
  const cost = option?.pointCost ?? 0;
  const after = available - cost;
  const physical = requiresShipping(prize);
  const outOfStock = option !== null && option.stock !== null && option.stock <= 0;
  const blocked = !me || (option !== null && after < 0) || outOfStock;

  const fields = (
    <>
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
    </>
  );
  const nextSteps = (
    <div className="next-steps">
      <h3>What happens next</h3>
      <ol>
        <li>We hold {range ? "the points" : `${cost.toLocaleString("en-US")} points`} from your balance right away.</li>
        <li>An admin approves and orders it. You get a Slack DM at every step{physical ? ", with a link that shows where it is" : ""}.</li>
        <li>If it&apos;s declined, the held points go straight back to your balance.</li>
      </ol>
    </div>
  );

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} sidebar={sidebar} points={config} />
      <main className="page">
        <nav className="breadcrumb" aria-label="Breadcrumb">
          <Link href="/rewards">Rewards</Link> <span aria-hidden="true">/</span>{" "}
          <Link href={`/rewards/${prize.id}${option?.id ? `?option=${option.id}` : ""}`}>{prize.name}</Link> <span aria-hidden="true">/</span>{" "}
          Checkout
        </nav>
        <h1>Checkout</h1>

        <div className="checkout">
          <section className="card checkout-main">
            {physical ? (
              <DeliveryForm
                action={requestRedemptionAction}
                review={reviewDeliveryAction}
                initial={prefill?.initial ?? emptyDelivery()}
                prefilled={`Only you and the people who send it can see this. ${PREFILL_TEXT[prefill?.source ?? "none"] ?? ""}`.trim()}
                savedChoice={{ saved: prefill?.saved ?? null }}
                confirmLabel={`Confirm and request it for ${cost.toLocaleString("en-US")} points`}
                busyLabel="Placing your request…"
                disabled={blocked}
                footer={nextSteps}
              >
                {fields}
              </DeliveryForm>
            ) : (
              <CheckoutForm
                action={requestRedemptionAction}
                submitLabel={`Request it for ${cost.toLocaleString("en-US")} points`}
                disabled={blocked}
                amount={range ? { ...range, dollarsPerPoint: config.dollarsPerPoint, available } : undefined}
              >
                {fields}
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
                {nextSteps}
              </CheckoutForm>
            )}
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
