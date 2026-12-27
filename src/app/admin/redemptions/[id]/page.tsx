import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { RedemptionActions, RedemptionFacts, vendorFor } from "@/components/admin/RedemptionActions";
import { OrderDmState, StatusLinkTools } from "@/components/admin/OrderTracking";
import { StatusBadge, StatusTracker } from "@/components/shop/Status";
import { isAdminAccess } from "@/lib/auth/authorize";
import { requireFulfilmentPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getNotificationSlack, getPointsWriter, getUserStore } from "@/lib/data";
import type { LedgerEntry, Redemption, RedemptionStatus } from "@/lib/domain/types";
import { formatDateTime } from "@/lib/format";
import { dollarsFor, formatUsd } from "@/lib/points/math";
import { isOneStepRedemption, STATUS_TIMESTAMP, statusLabel } from "@/lib/points/redemptions";
import { isQueuePrize } from "@/lib/premium/queue";
import { orderStatusUrl } from "@/lib/premium/status-link";
import { linkDeliveryBlocker } from "@/lib/redemptions/deliver";
import { QUEUE_FILTER_LABELS, queueStage } from "@/lib/redemptions/queue";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Redemption" };

const LEDGER_WORDS: Partial<Record<LedgerEntry["kind"], string>> = {
  hold: "Points held",
  release: "Points returned",
  spend: "Points spent",
};

type HistoryItem = { at: Date; text: string };

/**
 * Status steps (from the redemption's timestamps) and the points entries, oldest first. A custom
 * prize or donation that was marked redeemed shows "Redeemed", not the ordered/delivered steps
 * it went through underneath.
 */
function history(r: Redemption, ledger: LedgerEntry[]): HistoryItem[] {
  const redeemed = isOneStepRedemption(r) && r.deliveredAt !== null;
  const steps: HistoryItem[] = (Object.keys(STATUS_TIMESTAMP) as RedemptionStatus[]).flatMap((s) => {
    const at = r[STATUS_TIMESTAMP[s]];
    if (redeemed && (s === "ordered" || s === "shipped")) return [];
    return at ? [{ at, text: statusLabel(r, s, true) }] : [];
  });
  const points: HistoryItem[] = ledger
    .filter((e) => e.redemptionId === r.id && LEDGER_WORDS[e.kind])
    .map((e) => ({ at: e.createdAt, text: `${LEDGER_WORDS[e.kind]}: ${e.amount.toLocaleString("en-US")}${e.createdBy ? ` (by ${e.createdBy})` : ""}` }));
  return [...steps, ...points].sort((a, b) => a.at.getTime() - b.at.getTime());
}

export default async function AdminRedemptionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Admins and rewards managers.
  const user = await requireFulfilmentPage(`/admin/redemptions/${id}`);
  // Not a redemption id at all (Postgres would refuse it as a uuid): not found, not an error.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) && !id.startsWith("mem-")) notFound();
  const store = await getUserStore();
  const r = await store.getRedemption(id);
  if (!r) notFound();
  // Settings and the ledger are admin-only under row level security: a rewards manager's page reads
  // the point value and this request's own points entries with the service role, after the check.
  const writer = isAdminAccess(user.access) ? store : await getPointsWriter();
  const [person, prize, settings, ledger] = await Promise.all([
    store.getPerson(r.personId),
    store.getPrize(r.prizeId),
    writer.getSettings(),
    writer.listLedger({ personId: r.personId }).then((entries) => entries.filter((e) => e.redemptionId === r.id)),
  ]);
  const timeZone = appTimezone();
  // Something we ship: who is buying it, its status link (made here for an older order; nothing is
  // sent) and whether this stage's DM reached them. The link and the DM record: service role, after the check.
  const service = await getPointsWriter();
  const placed = isQueuePrize(prize?.type) && (r.status === "ordered" || r.status === "shipped" || r.status === "delivered");
  const [claims, link, dms] = await Promise.all([
    isQueuePrize(prize?.type) && !placed ? store.listOrderClaims({ redemptionIds: [r.id] }) : Promise.resolve([]),
    placed ? orderStatusUrl(service, { kind: "request", id: r.id }) : Promise.resolve(null),
    placed ? service.listOrderDms({ redemptionIds: [r.id], directGiftIds: [] }) : Promise.resolve([]),
  ]);
  const claimant = claims[0]?.claimedByPersonId ? await store.getPerson(claims[0].claimedByPersonId) : null;
  const vendor = vendorFor(r, prize ?? undefined);
  const stage = queueStage(r);
  const items = history(r, ledger);

  return (
    <main className="request-detail">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link prefetch={false} href="/admin/redemptions">Redemptions</Link> <span aria-hidden="true">/</span>{" "}
        <Link prefetch={false} href={`/admin/redemptions?status=${stage}`}>{QUEUE_FILTER_LABELS[stage]}</Link> <span aria-hidden="true">/</span> {r.prizeName}
      </nav>
      <div className="toolbar">
        <h1>
          {r.prizeName}
          {r.optionLabel ? <span className="muted"> · {r.optionLabel}</span> : null}
        </h1>
        <StatusBadge redemption={r} showApprovalSource />
      </div>
      <p className="muted">
        {person?.realName ?? person?.displayName ?? "Unknown"}
        {person?.email ? ` (${person.email})` : ""} · requested {formatDateTime(r.requestedAt, timeZone)} · {r.points.toLocaleString("en-US")} pts ≈{" "}
        {formatUsd(dollarsFor(r.points, settings.dollarsPerPoint))}
      </p>

      <StatusTracker redemption={r} timeZone={timeZone} showApprovalSource />

      <div className="redemption-detail">
        <section className="card" aria-labelledby="next-title">
          <h2 id="next-title">Next step</h2>
          {stage === "done" ? (
            <p className="muted">
              Nothing left to do
              {r.status === "declined" ? ": it was declined and the points went back." : r.status === "cancelled" ? ": the requester cancelled it and the points went back." : "."}
            </p>
          ) : null}
          <RedemptionActions
            r={r}
            prize={prize ?? undefined}
            vendor={vendor}
            linkBlocker={linkDeliveryBlocker(getNotificationSlack() !== null, person ?? undefined)}
            admin={isAdminAccess(user.access)}
            buyer={claims[0] ? (claimant?.realName ?? claimant?.displayName ?? claims[0].claimedBy) : null}
          />
          <OrderDmState order={{ kind: "request", id: r.id }} dm={dms.find((d) => d.stage === r.status) ?? null} now={new Date()} timeZone={timeZone} />
        </section>

        <section className="card" aria-labelledby="details-title">
          <h2 id="details-title">Details</h2>
          <RedemptionFacts r={r} prize={prize ?? undefined} timeZone={timeZone} />
          <p className="small muted">
            Fulfilled by {r.provider === "tremendous" ? "Tremendous" : r.provider === "manual" ? "hand (manual)" : r.provider}
            {r.providerStatus || !vendor ? "" : "; no vendor order yet"}.
            {prize && isAdminAccess(user.access) ? (
              <>
                {" "}
                <Link prefetch={false} href={`/admin/prizes/${prize.id}`}>Edit the prize</Link>
              </>
            ) : null}
          </p>
        </section>

        {placed ? (
          <section className="card" aria-labelledby="status-link-title">
            <h2 id="status-link-title">Status page</h2>
            {link ? <StatusLinkTools order={{ kind: "request", id: r.id }} url={link} /> : <p className="muted small">The status link ended 90 days after delivery.</p>}
          </section>
        ) : null}

        <section className="card" aria-labelledby="history-title">
          <h2 id="history-title">History</h2>
          <ol className="history">
            {items.map((item, i) => (
              <li key={i}>
                <span className="muted small">{formatDateTime(item.at, timeZone)}</span> {item.text}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </main>
  );
}
