import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { StatusBadge } from "@/components/shop/Status";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import type { Person, Prize, Redemption, RedemptionStatus } from "@/lib/domain/types";
import { formatDateTime } from "@/lib/format";
import { dollarsFor, formatUsd } from "@/lib/points/math";
import { isOpen, NEXT_STATUSES, REDEMPTION_STATUSES, STATUS_LABELS } from "@/lib/points/redemptions";
import { transitionRedemptionAction } from "../points-actions";

export const dynamic = "force-dynamic";

const FILTERS = ["open", ...REDEMPTION_STATUSES, "all"] as const;
type Filter = (typeof FILTERS)[number];

function Actions({ r, prize }: { r: Redemption; prize: Prize | undefined }) {
  const giftCard = prize?.type === "gift_card";
  const physical = prize?.type === "apparel";
  // A gift card is delivered by sending its code ("shipped"), so it can't skip that step.
  const steps = NEXT_STATUSES[r.status].filter((to) => !(giftCard && to === "delivered" && !r.shippedAt));
  const hidden = (to: RedemptionStatus) => (
    <>
      <input type="hidden" name="id" value={r.id} />
      <input type="hidden" name="to" value={to} />
    </>
  );
  return (
    <div className="fulfil-actions">
      {steps.map((to) => {
        if (to === "approved") {
          return (
            <ActionForm key={to} action={transitionRedemptionAction} submitLabel="Approve (keeps the hold)">
              {hidden(to)}
            </ActionForm>
          );
        }
        if (to === "declined") {
          return (
            <ActionForm key={to} action={transitionRedemptionAction} submitLabel={`Decline (returns ${r.points} pts)`} variant="secondary" className="inline-form">
              {hidden(to)}
              <label className="field">
                <span>Note to them (optional)</span>
                <input name="note" maxLength={1000} placeholder="Why it can't happen" />
              </label>
            </ActionForm>
          );
        }
        if (to === "ordered") {
          return (
            <ActionForm key={to} action={transitionRedemptionAction} submitLabel={`Mark ordered (spends ${r.points} pts)`} className="inline-form">
              {hidden(to)}
              <label className="field">
                <span>Order reference (optional)</span>
                <input name="providerRef" maxLength={200} placeholder="Receipt or order number" />
              </label>
            </ActionForm>
          );
        }
        if (to === "shipped") {
          return (
            <ActionForm key={to} action={transitionRedemptionAction} submitLabel={giftCard ? "Send the code" : "Mark shipped"} className="inline-form">
              {hidden(to)}
              {giftCard ? (
                <label className="field">
                  <span>Gift card code</span>
                  <input name="giftCardCode" required maxLength={500} autoComplete="off" spellCheck={false} />
                </label>
              ) : (
                <label className="field">
                  <span>Tracking link{physical ? "" : " (optional)"}</span>
                  <input name="trackingUrl" type="url" placeholder="https://…" />
                </label>
              )}
            </ActionForm>
          );
        }
        return (
          <ActionForm key={to} action={transitionRedemptionAction} submitLabel="Mark delivered" variant="secondary" className="inline-form">
            {hidden(to)}
          </ActionForm>
        );
      })}
      {r.status === "ordered" || r.status === "shipped" || r.status === "delivered" ? (
        <p className="muted small">Already ordered, so it can&apos;t be declined. Use a points adjustment if you need to give points back.</p>
      ) : null}
    </div>
  );
}

function Card({ r, person, prize, rate, timeZone }: { r: Redemption; person: Person | undefined; prize: Prize | undefined; rate: number; timeZone: string }) {
  const s = r.shipping;
  return (
    <li className="card fulfil-card">
      <div className="fulfil-head">
        <div>
          <strong>{r.prizeName}</strong>
          {r.optionLabel ? <span className="muted"> · {r.optionLabel}</span> : null}
          <p className="muted small">
            {person?.realName ?? person?.displayName ?? "Unknown"} {person?.email ? `(${person.email})` : ""} · requested{" "}
            {formatDateTime(r.requestedAt, timeZone)} · {r.points.toLocaleString("en-US")} pts ≈ {formatUsd(dollarsFor(r.points, rate))}
          </p>
        </div>
        <StatusBadge status={r.status} />
      </div>
      <div className="fulfil-body">
        {s ? (
          <address className="address small">
            <strong>Ship to</strong>
            <br />
            {s.name}, {s.line1}
            {s.line2 ? `, ${s.line2}` : ""}, {[s.city, s.region, s.postalCode].filter(Boolean).join(" ")}, {s.country} · {s.phone}
          </address>
        ) : null}
        {r.trackingUrl ? (
          <p className="small">
            Tracking:{" "}
            <a href={r.trackingUrl} target="_blank" rel="noopener noreferrer nofollow">
              {r.trackingUrl}
            </a>
          </p>
        ) : null}
        {prize?.type === "gift_card" && r.shippedAt ? <p className="small">Gift card code sent ✓</p> : null}
        {r.providerRef ? <p className="small muted">Order ref: {r.providerRef}</p> : null}
        {r.adminNote ? <p className="small">Note: {r.adminNote}</p> : null}
      </div>
      <Actions r={r} prize={prize} />
    </li>
  );
}

export default async function FulfillmentPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireAdminPage("/admin/redemptions");
  const requested = (await searchParams).status ?? "open";
  const filter: Filter = (FILTERS as readonly string[]).includes(requested) ? (requested as Filter) : "open";
  const store = await getUserStore();
  const [all, people, prizes, settings] = await Promise.all([
    store.listRedemptions(),
    store.listPeople(),
    store.listPrizes({ includeHidden: true }),
    store.getSettings(),
  ]);
  const shown = all
    .filter((r) => (filter === "all" ? true : filter === "open" ? isOpen(r.status) : r.status === filter))
    // Oldest open requests first, so nothing waits forever.
    .sort((a, b) => (filter === "open" ? a.requestedAt.getTime() - b.requestedAt.getTime() : b.requestedAt.getTime() - a.requestedAt.getTime()));
  const peopleById = new Map(people.map((p) => [p.id, p]));
  const prizesById = new Map(prizes.map((p) => [p.id, p]));
  const count = (f: Filter) => (f === "all" ? all.length : f === "open" ? all.filter((r) => isOpen(r.status)).length : all.filter((r) => r.status === f).length);
  const timeZone = appTimezone();

  return (
    <main>
      <div className="toolbar">
        <h1>Redemptions</h1>
        <div className="toolbar-end">
          <a className="button secondary" href="/admin/export/redemptions">
            Export CSV
          </a>
        </div>
      </div>
      <p className="muted">
        Fulfillment is manual: approve, place the order yourself, then mark it ordered, shipped (paste the tracking link or gift card
        code) and delivered. The requester gets a Slack DM at each step.
      </p>
      <nav className="category-tabs" aria-label="Filter by status">
        {FILTERS.map((f) => (
          <Link key={f} href={`/admin/redemptions?status=${f}`} className={f === filter ? "chip selected" : "chip"} aria-current={f === filter ? "page" : undefined}>
            {f === "open" ? "Needs action" : f === "all" ? "All" : STATUS_LABELS[f]} <span>{count(f)}</span>
          </Link>
        ))}
      </nav>
      {shown.length === 0 ? (
        <p className="card muted empty">Nothing here{filter === "open" ? ". All caught up! 🎉" : "."}</p>
      ) : (
        <ul className="fulfil-list">
          {shown.map((r) => (
            <Card key={r.id} r={r} person={peopleById.get(r.personId)} prize={prizesById.get(r.prizeId)} rate={settings.dollarsPerPoint} timeZone={timeZone} />
          ))}
        </ul>
      )}
    </main>
  );
}
