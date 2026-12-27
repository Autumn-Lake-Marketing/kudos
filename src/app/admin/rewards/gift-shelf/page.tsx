import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { PrizeImage } from "@/components/shop/PrizeImage";
import { canManageGiving } from "@/lib/auth/authorize";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import type { Prize, PrizeSourcing } from "@/lib/domain/types";
import { formatDate } from "@/lib/format";
import { rateRuleText } from "@/lib/points/amounts";
import { AMAZON_PRICE_DETAIL, AMAZON_PRICE_NOTE, soldOnAmazon } from "@/lib/premium/amazon";
import { centsText, isSaleActive, MANUAL_CHECK_DAYS, markupText, needsManualCheck, premiumPoints, shippingText, STOCK_LABELS } from "@/lib/points/premium";
import { photoCountText } from "@/lib/points/prize-photos";
import { ackShippingChangeAction, decidePriceReviewAction, saveMarkupAction } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Gift shelf" };

const FILTERS = ["all", "live", "drafts", "hidden", "review", "manual"] as const;
type ShelfFilter = (typeof FILTERS)[number];
const FILTER_LABELS: Record<ShelfFilter, string> = { all: "All", live: "In the shop", drafts: "Drafts", hidden: "Hidden (stock)", review: "Price review", manual: "Needs a manual check" };

function status(prize: Prize): { label: string; className: string } {
  if (prize.isArchived) return { label: "Archived", className: "pill" };
  if (prize.stockHidden) return { label: "Hidden: stock", className: "pill warn" };
  return prize.isPublished ? { label: "In the shop", className: "pill ok" } : { label: "Draft", className: "pill" };
}

/**
 * Admin > Rewards > Gift shelf: every premium gift with its buying details (admin-only: link, store,
 * costs, stock, last checked), the suggested points, waiting price reviews, and the markup (which
 * only super admins and owners change). Nothing here is ever sent to a member.
 */
export default async function GiftShelfPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const admin = await requireAdminPage("/admin/rewards/gift-shelf");
  const show = (FILTERS as readonly string[]).includes((await searchParams).show ?? "") ? ((await searchParams).show as ShelfFilter) : "all";
  const store = await getUserStore();
  const [prizes, sourcing, reviews, settings] = await Promise.all([
    store.listPrizes({ includeHidden: true }),
    store.listPrizeSourcing(),
    store.listPriceReviews({ statuses: ["pending"] }),
    store.getSettings(),
  ]);
  const gifts = prizes.filter((p) => p.type === "premium_gift" && !p.isArchived);
  const bySourcing = new Map<string, PrizeSourcing>(sourcing.map((s) => [s.prizeId, s]));
  const reviewFor = new Map(reviews.map((r) => [r.prizeId, r]));
  const urls = await store.prizeImageUrls(gifts.flatMap((g) => g.images.slice(0, 1)));
  const timeZone = appTimezone();
  const now = new Date();
  const matches = (g: Prize, f: ShelfFilter) =>
    f === "all" ||
    (f === "live" && g.isPublished && !g.stockHidden) ||
    (f === "drafts" && !g.isPublished) ||
    (f === "hidden" && g.stockHidden === true) ||
    (f === "review" && reviewFor.has(g.id)) ||
    (f === "manual" && g.isPublished && needsManualCheck(bySourcing.get(g.id), now));
  const shown = gifts.filter((g) => matches(g, show));
  const superAdmin = canManageGiving(admin);
  const giftName = new Map(gifts.map((g) => [g.id, g.name]));
  const shippingChanged = sourcing.filter((s) => (s.shippingWasCents ?? null) !== null && giftName.has(s.prizeId));

  return (
    <main>
      <div className="toolbar">
        <h1>Gift shelf</h1>
        <div className="toolbar-end">
          {superAdmin ? (
            <Link className="button secondary" href="/admin/rewards/gift-shelf/import">
              Import photos
            </Link>
          ) : null}
          <Link className="button secondary" href="/admin/prizes/new">
            Add a gift
          </Link>
        </div>
      </div>
      <p className="muted">
        Real products we buy and ship. Points = regular cost {markupText(settings.premiumMarkup)}, at {rateRuleText(settings.dollarsPerPoint) ?? "no point value"}, rounded up to
        the next 5. Buying details on this page are for admins only. Every day Kudos looks at each gift&apos;s store page; a price change that
        would move the points waits for a review below, and points never change on their own. Some stores block the check: those gifts say
        &ldquo;Needs a manual check&rdquo; until you record a price for them, which counts for {MANUAL_CHECK_DAYS} days.
      </p>

      {superAdmin ? (
        <section className="card">
          <h2>Markup</h2>
          <ActionForm action={saveMarkupAction} submitLabel="Save markup" className="inline-form">
            <label className="field inline">
              <span>Markup over cost</span>
              <input name="markup" inputMode="decimal" required defaultValue={settings.premiumMarkup.toFixed(4).replace(/0{1,2}$/, "")} size={6} />
            </label>
            <label className="field inline">
              <span>Review a price change over (%)</span>
              <input name="threshold" inputMode="numeric" required defaultValue={settings.priceReviewThresholdPct} size={4} />
            </label>
          </ActionForm>
          <p className="muted small">Changing it changes the suggested points only; each gift keeps its points until an admin saves new ones.</p>
        </section>
      ) : null}

      {reviews.length > 0 ? (
        <section className="card">
          <h2>Price reviews waiting ({reviews.length})</h2>
          <ul className="review-list">
            {reviews.map((r) => (
              <li key={r.id} className="review-row">
                <div>
                  <Link href={`/admin/rewards/gift-shelf/${r.prizeId}`} prefetch={false}>
                    <strong>{giftName.get(r.prizeId) ?? "A gift"}</strong>
                  </Link>
                  <p className="small">
                    Regular price {centsText(r.oldCostCents)} → <strong>{centsText(r.newCostCents)}</strong> · points {r.oldPoints?.toLocaleString("en-US") ?? "—"} →{" "}
                    <strong>{r.newPoints.toLocaleString("en-US")}</strong>
                  </p>
                  <p className="muted small">Found {formatDate(r.createdAt, timeZone)}</p>
                </div>
                <div className="row-actions">
                  <ActionForm action={decidePriceReviewAction} submitLabel="Accept new points" className="row-action">
                    <input type="hidden" name="reviewId" value={r.id} />
                    <input type="hidden" name="decision" value="accept" />
                  </ActionForm>
                  <ActionForm action={decidePriceReviewAction} submitLabel="Dismiss" variant="secondary" className="row-action">
                    <input type="hidden" name="reviewId" value={r.id} />
                    <input type="hidden" name="decision" value="dismiss" />
                  </ActionForm>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {shippingChanged.length > 0 ? (
        <section className="card">
          <h2>Shipping changed ({shippingChanged.length})</h2>
          <ul className="review-list">
            {shippingChanged.map((s) => (
              <li key={s.prizeId} className="review-row">
                <div>
                  <Link href={`/admin/rewards/gift-shelf/${s.prizeId}`} prefetch={false}>
                    <strong>{giftName.get(s.prizeId)}</strong>
                  </Link>
                  <p className="small">
                    Shipping {shippingText(s.shippingWasCents)} → <strong>{shippingText(s.shippingCents)}</strong>
                  </p>
                  {s.shippingChangedAt ? <p className="muted small">Found {formatDate(s.shippingChangedAt, timeZone)}. Points don&apos;t include shipping.</p> : null}
                </div>
                <ActionForm action={ackShippingChangeAction} submitLabel="Got it" variant="secondary" className="row-action">
                  <input type="hidden" name="prizeId" value={s.prizeId} />
                  <input type="hidden" name="seenCents" value={s.shippingCents ?? ""} />
                </ActionForm>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <nav className="category-tabs" aria-label="Filter gifts">
        {FILTERS.map((f) => (
          <Link key={f} href={`/admin/rewards/gift-shelf?show=${f}`} className={f === show ? "chip selected" : "chip"} aria-current={f === show ? "page" : undefined}>
            {FILTER_LABELS[f]} <span>{gifts.filter((g) => matches(g, f)).length}</span>
          </Link>
        ))}
      </nav>

      {shown.length === 0 ? (
        <p className="card muted empty">{gifts.length === 0 ? "No premium gifts yet. Add one, or load the starter shelf (see the README)." : "Nothing here."}</p>
      ) : (
        <div className="card table-card table-scroll">
          <table className="shelf-table">
            <thead>
              <tr>
                <th scope="col">Gift</th>
                <th scope="col" className="num">
                  Points
                </th>
                <th scope="col" className="num">
                  Regular / now
                </th>
                <th scope="col">Store</th>
                <th scope="col">Stock</th>
                <th scope="col">Checked</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((g) => {
                const s = bySourcing.get(g.id);
                const suggested = premiumPoints(s?.regularCostCents ?? null, settings.premiumMarkup, settings.dollarsPerPoint);
                const st = status(g);
                const sale = isSaleActive(g, now);
                return (
                  <tr key={g.id}>
                    <td>
                      <Link href={`/admin/rewards/gift-shelf/${g.id}`} prefetch={false} className="shelf-gift">
                        <PrizeImage src={urls.get(g.images[0]?.id ?? "")} alt="" type={g.type} className="thumb-image" />
                        <span>
                          <strong>{g.name}</strong>
                          {s?.tier ? <span className="muted small"> · {s.tier}</span> : null}
                          <span className="muted small block">{photoCountText(g.images)}</span>
                        </span>
                      </Link>
                    </td>
                    <td className="num">
                      {sale ? (
                        <>
                          <span className="sale-tag">Sale</span> <s className="muted">{g.pointCost?.toLocaleString("en-US")}</s> <strong>{g.salePointCost?.toLocaleString("en-US")}</strong>
                        </>
                      ) : (
                        <strong>{g.pointCost?.toLocaleString("en-US")}</strong>
                      )}
                      {suggested !== null && suggested !== g.pointCost ? <span className="muted small block">suggested {suggested.toLocaleString("en-US")}</span> : null}
                      {reviewFor.has(g.id) ? <span className="pill warn block">Review</span> : null}
                    </td>
                    <td className="num small">
                      {centsText(s?.regularCostCents)} / {centsText(s?.currentCostCents)}
                    </td>
                    <td className="small">
                      {s?.buyUrl ? (
                        <a href={s.buyUrl} target="_blank" rel="noreferrer noopener">
                          {s.supplier ?? "Buy link"} ↗
                        </a>
                      ) : (
                        (s?.supplier ?? <span className="muted">Not set</span>)
                      )}
                    </td>
                    <td className="small">{s ? STOCK_LABELS[s.stockStatus] : <span className="muted">No details</span>}</td>
                    <td className="small muted">
                      {s?.lastCheckedAt ? formatDate(s.lastCheckedAt, timeZone) : "Never"}
                      <span className="block">{soldOnAmazon(s) ? "Not checked daily (Amazon)" : s?.botCheckedAt ? `Daily check: ${formatDate(s.botCheckedAt, timeZone)}` : s?.buyUrl ? "Daily check: not yet" : "No buy link"}</span>
                      {soldOnAmazon(s) ? (
                        <span className="pill warn block" title={AMAZON_PRICE_DETAIL}>
                          {AMAZON_PRICE_NOTE}
                        </span>
                      ) : needsManualCheck(s, now) ? (
                        <span className="pill warn block" title={s?.botNote ?? undefined}>
                          Needs a manual check
                        </span>
                      ) : s?.botResult === "manual" ? (
                        <span className="block">Couldn&apos;t read the store&apos;s page</span>
                      ) : null}
                    </td>
                    <td>
                      <span className={st.className}>{st.label}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
