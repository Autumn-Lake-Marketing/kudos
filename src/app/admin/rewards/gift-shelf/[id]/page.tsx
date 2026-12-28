import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { ProductTypeSelect } from "@/components/admin/ProductTypeSelect";
import { PrizeImage } from "@/components/shop/PrizeImage";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { formatDate, formatDateTime } from "@/lib/format";
import { adminTitleFrom } from "@/lib/meta/page-titles";
import { AMAZON_PRICE_DETAIL, AMAZON_PRICE_NOTE, soldOnAmazon } from "@/lib/premium/amazon";
import { centsText, isSaleActive, markupText, needsManualCheck, premiumPoints, shippingText, STOCK_LABELS, STOCK_STATUSES, toLocalInput } from "@/lib/points/premium";
import { photoCountText } from "@/lib/points/prize-photos";
import { ackShippingChangeAction, decidePriceReviewAction, recordPriceCheckAction, saveGiftPointsAction, saveProductTypeAction, saveSaleAction, saveSourcingAction } from "../../actions";

export const dynamic = "force-dynamic";

/** The tab: the gift's name (for an admin), else "Gift". */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return adminTitleFrom("Gift", async (store) => {
    const prize = await store.getPrize(id);
    return prize?.type === "premium_gift" ? prize.name : null;
  });
}

const dollars = (cents: number | null | undefined) => (cents === null || cents === undefined ? "" : (cents / 100).toFixed(2));

/** One premium gift: buying details, points (suggested or overridden with a reason), sale, price checks and reviews. */
export default async function GiftShelfItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireAdminPage(`/admin/rewards/gift-shelf/${id}`);
  const store = await getUserStore();
  const [prize, sourcing, checks, reviews, settings] = await Promise.all([
    store.getPrize(id),
    store.getPrizeSourcing(id),
    store.listPriceChecks({ prizeId: id, limit: 20 }),
    store.listPriceReviews({ prizeId: id }),
    store.getSettings(),
  ]);
  if (!prize || prize.type !== "premium_gift") notFound();
  const urls = await store.prizeImageUrls(prize.images.slice(0, 1));
  const timeZone = appTimezone();
  const suggested = premiumPoints(sourcing?.regularCostCents ?? null, settings.premiumMarkup, settings.dollarsPerPoint);
  const saleSuggested = premiumPoints(sourcing?.currentCostCents ?? null, settings.premiumMarkup, settings.dollarsPerPoint);
  const pending = reviews.find((r) => r.status === "pending");
  const sale = isSaleActive(prize);

  return (
    <main>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/admin/rewards/gift-shelf">Gift shelf</Link> <span aria-hidden="true">/</span> {prize.name}
      </nav>
      <div className="toolbar">
        <div className="shelf-gift">
          <PrizeImage src={urls.get(prize.images[0]?.id ?? "")} alt="" type={prize.type} className="thumb-image" />
          <div>
            <h1>{prize.name}</h1>
            <p className="muted small">{photoCountText(prize.images)}</p>
          </div>
        </div>
        <div className="toolbar-end">
          <Link className="button secondary" href={`/admin/prizes/${prize.id}#photos`}>
            Photos, description and publish
          </Link>
        </div>
      </div>
      <p className="muted">
        {prize.isPublished ? "In the shop." : "A draft: not in the shop yet."}
        {prize.stockHidden ? " Hidden from the shop: the last price check found it out of stock." : ""} Everything on this page is for admins only.
      </p>

      {pending ? (
        <section className="card notice">
          <h2>Price review waiting</h2>
          <p>
            The regular price went from {centsText(pending.oldCostCents)} to <strong>{centsText(pending.newCostCents)}</strong>. The rule gives{" "}
            <strong>{pending.newPoints.toLocaleString("en-US")} points</strong> (now {pending.oldPoints?.toLocaleString("en-US") ?? "—"}).
          </p>
          <div className="row-actions">
            <ActionForm action={decidePriceReviewAction} submitLabel="Accept new points" className="row-action">
              <input type="hidden" name="reviewId" value={pending.id} />
              <input type="hidden" name="decision" value="accept" />
            </ActionForm>
            <ActionForm action={decidePriceReviewAction} submitLabel="Dismiss" variant="secondary" className="row-action">
              <input type="hidden" name="reviewId" value={pending.id} />
              <input type="hidden" name="decision" value="dismiss" />
            </ActionForm>
          </div>
        </section>
      ) : null}

      {soldOnAmazon(sourcing) ? (
        <section className="card notice">
          <h2>{AMAZON_PRICE_NOTE}</h2>
          <p>
            {AMAZON_PRICE_DETAIL} The points, price and stock stay as they are until you do. Last price recorded:{" "}
            {sourcing?.lastCheckedAt ? formatDate(sourcing.lastCheckedAt, timeZone) : "never"}.
          </p>
        </section>
      ) : sourcing?.botCheckedAt && needsManualCheck(sourcing, new Date()) ? (
        <section className="card notice">
          <h2>Needs a manual check</h2>
          <p>
            The daily check couldn&apos;t read the store&apos;s page on {formatDate(sourcing.botCheckedAt, timeZone)}
            {sourcing.botNote ? `: ${sourcing.botNote}` : "."} {sourcing.buyUrl ? (
              <a href={sourcing.buyUrl} target="_blank" rel="noreferrer noopener">
                Open the store page ↗
              </a>
            ) : null}{" "}
            Then record what you see under Record a price check.
          </p>
        </section>
      ) : null}

      {sourcing && (sourcing.shippingWasCents ?? null) !== null ? (
        <section className="card notice">
          <h2>Shipping changed</h2>
          <p>
            Shipping went from {shippingText(sourcing.shippingWasCents)} to <strong>{shippingText(sourcing.shippingCents)}</strong>. Points don&apos;t include shipping, so nothing
            changed for teammates; adjust the points below if it matters.
          </p>
          <ActionForm action={ackShippingChangeAction} submitLabel="Got it" variant="secondary" className="row-action">
            <input type="hidden" name="prizeId" value={prize.id} />
            <input type="hidden" name="seenCents" value={sourcing.shippingCents ?? ""} />
          </ActionForm>
        </section>
      ) : null}

      <div className="columns">
        <section className="card">
          <h2>Points</h2>
          <p className="small">
            Suggested: <strong>{suggested === null ? "add the regular cost first" : `${suggested.toLocaleString("en-US")} points`}</strong>
            {suggested !== null ? <span className="muted"> ({centsText(sourcing?.regularCostCents)} {markupText(settings.premiumMarkup)})</span> : null}
          </p>
          <ActionForm action={saveGiftPointsAction} submitLabel="Save points" className="settings-form">
            <input type="hidden" name="prizeId" value={prize.id} />
            <label className="field">
              <span>Points</span>
              <input name="points" inputMode="numeric" required defaultValue={prize.pointCost ?? suggested ?? ""} />
            </label>
            <label className="field">
              <span>Why not the suggested points? (needed when they differ)</span>
              <input name="reason" maxLength={500} defaultValue={sourcing?.pointsOverrideReason ?? ""} />
            </label>
          </ActionForm>
        </section>

        <section className="card">
          <h2>Sale</h2>
          <p className="small">
            {sale ? (
              <>
                On sale: <strong>{prize.salePointCost?.toLocaleString("en-US")} points</strong>
                {prize.saleEndsAt ? ` until ${formatDateTime(prize.saleEndsAt, timeZone)}` : " until an admin ends it"}.
              </>
            ) : prize.salePointCost ? (
              "The last sale has ended."
            ) : (
              "Not on sale."
            )}
            {saleSuggested !== null && sourcing?.onSale ? <span className="muted"> At today&apos;s price the rule gives {saleSuggested.toLocaleString("en-US")}.</span> : null}
          </p>
          <ActionForm action={saveSaleAction} submitLabel="Save sale" className="settings-form">
            <input type="hidden" name="prizeId" value={prize.id} />
            <label className="field">
              <span>Sale points (empty = no sale)</span>
              <input name="salePoints" inputMode="numeric" defaultValue={sale ? (prize.salePointCost ?? "") : ""} />
            </label>
            <label className="field">
              <span>Ends ({timeZone}; empty = until you end it)</span>
              <input name="saleEndsAt" type="datetime-local" defaultValue={sale ? toLocalInput(prize.saleEndsAt, timeZone) : ""} />
            </label>
          </ActionForm>
        </section>
      </div>

      <section className="card">
        <h2>In the store</h2>
        <p className="muted small">Teammates filter Premium gifts and All rewards by product type and by brand{prize.brand ? ` (${prize.brand})` : ""}. The brand is on the prize page.</p>
        <ActionForm action={saveProductTypeAction} submitLabel="Save product type" className="settings-form">
          <input type="hidden" name="prizeId" value={prize.id} />
          {/* Remounts when the saved type changes, so the box never shows an old one. */}
          <ProductTypeSelect key={prize.productType ?? "none"} type={prize.type} value={prize.productType} />
        </ActionForm>
      </section>

      <section className="card">
        <h2>Buying details</h2>
        <ActionForm action={saveSourcingAction} submitLabel="Save buying details" className="settings-form form-grid">
          <input type="hidden" name="prizeId" value={prize.id} />
          <label className="field full">
            <span>Buy link</span>
            <input name="buyUrl" type="url" maxLength={1000} defaultValue={sourcing?.buyUrl ?? ""} placeholder="https://" />
          </label>
          <label className="field">
            <span>Store</span>
            <input name="supplier" maxLength={120} defaultValue={sourcing?.supplier ?? ""} />
          </label>
          <label className="field full">
            <span>Backup link (optional; another store, not Amazon)</span>
            <input name="backupBuyUrl" type="url" maxLength={1000} defaultValue={sourcing?.backupBuyUrl ?? ""} placeholder="https://" />
          </label>
          <label className="field">
            <span>Backup store</span>
            <input name="backupSupplier" maxLength={120} defaultValue={sourcing?.backupSupplier ?? ""} />
          </label>
          <label className="field">
            <span>What to buy (model, color)</span>
            <input name="buyNote" maxLength={500} defaultValue={sourcing?.buyNote ?? ""} />
          </label>
          <label className="field">
            <span>Regular cost (USD)</span>
            {/* The box and the value it was opened with remount together whenever the saved cost
                changes (e.g. a review accepted on this page), so a later save never writes an old cost. */}
            <input key={`cost-${sourcing?.regularCostCents ?? "none"}`} name="regularCost" inputMode="decimal" defaultValue={dollars(sourcing?.regularCostCents)} />
            <input key={`cost-was-${sourcing?.regularCostCents ?? "none"}`} type="hidden" name="regularCostWas" defaultValue={sourcing?.regularCostCents ?? ""} />
          </label>
          <label className="field">
            <span>Price group</span>
            <input name="tier" maxLength={40} defaultValue={sourcing?.tier ?? ""} placeholder="e.g. $50-150" />
          </label>
          <label className="field">
            <span>Old platform price (coins, 100 = $10)</span>
            <input name="compareCoins" inputMode="numeric" defaultValue={sourcing?.compareCoins ?? ""} />
          </label>
          <label className="field full">
            <span>Notes</span>
            <textarea name="notes" maxLength={2000} rows={2} defaultValue={sourcing?.notes ?? ""} />
          </label>
        </ActionForm>
        {sourcing ? (
          <p className="muted small">
            Now {centsText(sourcing.currentCostCents)} · {STOCK_LABELS[sourcing.stockStatus]}
            {sourcing.onSale ? " · on sale at the store" : ""}
            {(sourcing.shippingCents ?? null) !== null ? ` · shipping ${shippingText(sourcing.shippingCents)}` : ""} · checked {sourcing.lastCheckedAt ? formatDate(sourcing.lastCheckedAt, timeZone) : "never"}
            {sourcing.priceSource ? (
              <>
                {" "}
                · source:{" "}
                {/^https:\/\//.test(sourcing.priceSource) ? (
                  <a href={sourcing.priceSource} target="_blank" rel="noreferrer noopener">
                    link ↗
                  </a>
                ) : (
                  sourcing.priceSource
                )}
              </>
            ) : null}
          </p>
        ) : null}
      </section>

      <section className="card">
        <h2>Record a price check</h2>
        {sourcing ? (
          <ActionForm action={recordPriceCheckAction} submitLabel="Save price check" className="settings-form form-grid" resetOnSuccess>
            <input type="hidden" name="prizeId" value={prize.id} />
            <label className="field">
              <span>Price you saw (USD)</span>
              <input name="observed" inputMode="decimal" />
            </label>
            <label className="field">
              <span>Regular price, if it shows one (USD)</span>
              <input name="regular" inputMode="decimal" />
            </label>
            <label className="field">
              <span>Stock</span>
              <select name="stockStatus" defaultValue="in_stock">
                {STOCK_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STOCK_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
            <label className="check">
              <input type="checkbox" name="onSale" /> It&apos;s a sale price
            </label>
            <label className="field full">
              <span>Where you checked (link or a few words)</span>
              <input name="source" maxLength={1000} />
            </label>
            <label className="field full">
              <span>Note (optional)</span>
              <input name="note" maxLength={500} />
            </label>
          </ActionForm>
        ) : (
          <p className="muted">Save the buying details first.</p>
        )}
        <p className="muted small">Out of stock or discontinued hides it from the shop until a check finds it in stock. A new regular price that moves the points waits for a review.</p>
      </section>

      <section className="card">
        <h2>Price history</h2>
        {checks.length === 0 ? (
          <p className="muted">No checks yet.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col" className="num">
                    Seen
                  </th>
                  <th scope="col" className="num">
                    Regular
                  </th>
                  <th scope="col">Stock</th>
                  <th scope="col">By</th>
                  <th scope="col">Note</th>
                </tr>
              </thead>
              <tbody>
                {checks.map((c) => (
                  <tr key={c.id}>
                    <td className="small">{formatDateTime(c.checkedAt, timeZone)}</td>
                    <td className="num small">
                      {centsText(c.observedCents)}
                      {c.onSale ? " (sale)" : ""}
                    </td>
                    <td className="num small">{centsText(c.regularCents)}</td>
                    <td className="small">{STOCK_LABELS[c.stockStatus]}</td>
                    <td className="small muted">{c.checkedBy === "bot" ? "Daily check" : (c.actor ?? "Admin")}</td>
                    <td className="small muted">{c.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {reviews.some((r) => r.status !== "pending") ? (
          <>
            <h3>Past reviews</h3>
            <ul className="small">
              {reviews
                .filter((r) => r.status !== "pending")
                .map((r) => (
                  <li key={r.id}>
                    {centsText(r.oldCostCents)} → {centsText(r.newCostCents)}, {r.oldPoints?.toLocaleString("en-US") ?? "—"} → {r.newPoints.toLocaleString("en-US")} points: {r.status}
                    {r.decidedBy ? ` by ${r.decidedBy}` : ""}
                  </li>
                ))}
            </ul>
          </>
        ) : null}
      </section>
    </main>
  );
}
