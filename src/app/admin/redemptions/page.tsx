import type { Metadata } from "next";
import Link from "next/link";
import { LinkProgress } from "@/components/LinkProgress";
import { ActionForm } from "@/components/ActionForm";
import { RequestRow } from "@/components/admin/RequestRow";
import { OrderButton, vendorFor } from "@/components/admin/RedemptionActions";
import { StatusBadge } from "@/components/shop/Status";
import { requireFulfilmentPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getPointsWriter, getUserStore } from "@/lib/data";
import type { RequestListRow } from "@/lib/data/store";
import type { RedemptionStatus } from "@/lib/domain/types";
import { formatDate } from "@/lib/format";
import { providerFor } from "@/lib/fulfillment/registry";
import { answersText } from "@/lib/points/amounts";
import { REDEMPTION_STATUSES, STATUS_LABELS } from "@/lib/points/redemptions";
import { autoApproval } from "@/lib/redemptions/auto-approve";
import {
  inFilter,
  needsAttention,
  OPEN_STATUSES,
  parseQueueFilter,
  primaryAction,
  QUEUE_FILTER_LABELS,
  QUEUE_FILTERS,
  type PrimaryAction,
  type QueueFilter,
} from "@/lib/redemptions/queue";
import { checkVendorOrderAction, redeemRedemptionAction, sendGiftCardLinkAction, transitionRedemptionAction } from "../points-actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Redemptions" };

/** The one next step for a row, as a one-click button. */
function NextStep({ r, action }: { r: RequestListRow["redemption"]; action: PrimaryAction }) {
  if (action.kind === "check-vendor") {
    return (
      <ActionForm action={checkVendorOrderAction} submitLabel={action.label} variant="secondary" className="row-action">
        <input type="hidden" name="id" value={r.id} />
      </ActionForm>
    );
  }
  if (action.kind === "send-link") {
    return (
      <ActionForm action={sendGiftCardLinkAction} submitLabel={action.label} className="row-action">
        <input type="hidden" name="id" value={r.id} />
      </ActionForm>
    );
  }
  if (action.kind === "redeem") {
    return (
      <div className="with-note">
        <ActionForm action={redeemRedemptionAction} submitLabel={action.label} className="row-action">
          <input type="hidden" name="id" value={r.id} />
        </ActionForm>
        <span className="manual-note">{action.note}</span>
      </div>
    );
  }
  const form = (
    <ActionForm action={transitionRedemptionAction} submitLabel={action.label} variant={action.to === "approved" || action.to === "ordered" ? "primary" : "secondary"} className="row-action">
      <input type="hidden" name="id" value={r.id} />
      <input type="hidden" name="to" value={action.to} />
    </ActionForm>
  );
  return action.note ? (
    <div className="with-note">
      {form}
      <span className="manual-note">{action.note}</span>
    </div>
  ) : (
    form
  );
}

function Row({ redemption: r, name, prize, timeZone }: RequestListRow & { timeZone: string }) {
  const ctx = { vendor: vendorFor(r, prize)?.name ?? null, prize, denominationId: r.denominationId };
  const action = primaryAction(r, ctx);
  const order = prize?.type === "premium_gift" && (r.status === "approved" || r.status === "ordered");
  const attention = needsAttention(r, ctx);
  const href = `/admin/redemptions/${r.id}`;
  return (
    <RequestRow>
      <td role="cell">
        <strong>{name}</strong>
      </td>
      <td role="cell">
        <Link href={href} prefetch={false} className="row-link">
          {r.prizeName}<span className="visually-hidden"> for {name}</span>
          <LinkProgress />
        </Link>
        {r.optionLabel ? <span className="muted"> · {r.optionLabel}</span> : null}
        {answersText(r.answers) ? <span className="muted small"> · {answersText(r.answers)}</span> : null}
      </td>
      <td role="cell" className="num">{r.points.toLocaleString("en-US")} pts</td>
      <td role="cell">
        <StatusBadge redemption={r} showApprovalSource />
      </td>
      <td role="cell" className="muted small">{formatDate(r.requestedAt, timeZone)}</td>
      <td role="cell" className="request-next">
        {order ? <OrderButton request={r} /> : action ? <NextStep r={r} action={action} /> : attention ? <span className="small attention">{attention}</span> : null}
        <span className="row-arrow" aria-hidden="true">›</span>
      </td>
    </RequestRow>
  );
}

export default async function FulfillmentPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  // Admins and rewards managers. Settings are admin-only under row level security, so the approval
  // mode is read with the service role, after the check.
  await requireFulfilmentPage("/admin/redemptions");
  const filter = parseQueueFilter((await searchParams).status);
  const store = await getUserStore();
  const waiting = filter === "needs-action" || filter === "in-progress";
  // The working tabs only need a count of completed requests, even after years of history.
  const closedStatuses = REDEMPTION_STATUSES.filter((status) => !OPEN_STATUSES.includes(status));
  const singleStatus = !(QUEUE_FILTERS as readonly string[]).includes(filter);
  const statuses = waiting ? OPEN_STATUSES : filter === "done" ? closedStatuses : singleStatus ? [filter as RedemptionStatus] : undefined;
  // Done and legacy single-status links only need state fields for the other tabs.
  // All deliberately shows the complete history, using the same small row projection.
  const [rows, closed, otherStates, settings] = await Promise.all([
    store.listRequestRows(statuses),
    waiting ? store.countRedemptions(closedStatuses) : 0,
    !waiting && statuses ? store.listRequestStates(REDEMPTION_STATUSES.filter((s) => !statuses.includes(s))) : [],
    getPointsWriter().then((writer) => writer.getSettings()),
  ]);
  const shown = rows
    .filter(({ redemption }) => inFilter(redemption, filter))
    .sort(({ redemption: a }, { redemption: b }) =>
      waiting ? a.requestedAt.getTime() - b.requestedAt.getTime() : b.requestedAt.getTime() - a.requestedAt.getTime(),
    );
  const states = [...rows.map(({ redemption }) => redemption), ...otherStates];
  const count = (f: QueueFilter) => states.filter((r) => inFilter(r, f)).length + (f === "done" || f === "all" ? closed : 0);
  const timeZone = appTimezone();
  const tremendousOn = providerFor({ type: "gift_card" }).id === "tremendous";
  const auto = autoApproval(settings, { type: "premium_gift" });
  const cards = autoApproval(settings, { type: "gift_card" });

  return (
    <main className="requests-page">
      <p className="eyebrow">Reward requests</p>
      <div className="toolbar">
        <h1>Redemptions</h1>
        <div className="toolbar-end">
          <Link className="button secondary" prefetch={false} href="/admin/approvals">
            Approvals
            <LinkProgress />
          </Link>
          <a className="button secondary" href="/admin/export/redemptions">
            Export CSV
          </a>
        </div>
      </div>
      <div className="approval-mode">
        <strong>{auto.on ? "Auto-approval is on" : "Manual approval"}</strong>
        <span>
          {auto.on ? (
            <>
              {cards.on ? "Requests are approved automatically when placed. Kudos orders gift cards through Tremendous and sends the links by Slack DM." : cards.reason}
              {" "}Order physical gifts and mark custom prizes and donations redeemed when fulfilled.
            </>
          ) : (
            <>Choose Approve to accept a request.{tremendousOn ? " Order with Tremendous buys the card and sends the link." : ""}</>
          )}
        </span>
      </div>
      <p className="muted small">Open any row for history and other actions, including decline. Viewing a request never approves it.</p>
      <nav className="category-tabs" aria-label="Filter redemptions">
        {QUEUE_FILTERS.map((f) => (
          <Link key={f} prefetch={false} href={`/admin/redemptions?status=${f}`} className={f === filter ? "chip selected" : "chip"} aria-current={f === filter ? "page" : undefined}>
            {QUEUE_FILTER_LABELS[f]} <span>{count(f)}</span>
            <LinkProgress />
          </Link>
        ))}
      </nav>
      {singleStatus ? <p className="muted small">Showing only “{STATUS_LABELS[filter as keyof typeof STATUS_LABELS]}”.</p> : null}
      {shown.length === 0 ? (
        <p className="card muted empty">Nothing here{filter === "needs-action" ? ". All caught up! 🎉" : "."}</p>
      ) : (
        <div className="card table-card">
          <table className="redemption-table" role="table" aria-label="Reward requests">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">Person</th>
                <th role="columnheader" scope="col">Prize</th>
                <th role="columnheader" scope="col" className="num">
                  Points
                </th>
                <th role="columnheader" scope="col">Status</th>
                <th role="columnheader" scope="col">Requested</th>
                <th role="columnheader" scope="col">Next step</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {shown.map((row) => (
                <Row key={row.redemption.id} {...row} timeZone={timeZone} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
