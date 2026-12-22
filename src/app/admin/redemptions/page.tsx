import type { Metadata } from "next";
import Link from "next/link";
import { LinkProgress } from "@/components/LinkProgress";
import { ActionForm } from "@/components/ActionForm";
import { OrderButton, vendorFor } from "@/components/admin/RedemptionActions";
import { StatusBadge } from "@/components/shop/Status";
import { requireFulfilmentPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getPointsWriter, getUserStore } from "@/lib/data";
import type { Person, Prize, Redemption } from "@/lib/domain/types";
import { formatDate } from "@/lib/format";
import { providerFor } from "@/lib/fulfillment/registry";
import { answersText } from "@/lib/points/amounts";
import { STATUS_LABELS } from "@/lib/points/redemptions";
import { autoApproval } from "@/lib/redemptions/auto-approve";
import {
  inFilter,
  needsAttention,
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
function NextStep({ r, action }: { r: Redemption; action: PrimaryAction }) {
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

function Row({ r, person, prize, timeZone }: { r: Redemption; person: Person | undefined; prize: Prize | undefined; timeZone: string }) {
  const ctx = { vendor: vendorFor(r, prize)?.name ?? null, prize, denominationId: r.denominationId };
  const action = primaryAction(r, ctx);
  const order = prize?.type === "premium_gift" && (r.status === "approved" || r.status === "ordered");
  const attention = needsAttention(r, ctx);
  const href = `/admin/redemptions/${r.id}`;
  return (
    <tr>
      <td>
        <strong>{person?.realName ?? person?.displayName ?? "Unknown"}</strong>
      </td>
      <td>
        <Link href={href} prefetch={false} className="row-link">
          {r.prizeName}
          <LinkProgress />
        </Link>
        {r.optionLabel ? <span className="muted"> · {r.optionLabel}</span> : null}
        {answersText(r.answers) ? <span className="muted small"> · {answersText(r.answers)}</span> : null}
      </td>
      <td className="num">{r.points.toLocaleString("en-US")} pts</td>
      <td>
        <StatusBadge redemption={r} />
      </td>
      <td className="muted small">{formatDate(r.requestedAt, timeZone)}</td>
      <td className="request-next">
        {order ? <OrderButton request={r} /> : action ? <NextStep r={r} action={action} /> : attention ? <span className="small attention">{attention}</span> : null}
        <span className="row-arrow" aria-hidden="true">›</span>
      </td>
    </tr>
  );
}

export default async function FulfillmentPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  // Admins and rewards managers. Settings are admin-only under row level security, so the approval
  // mode is read with the service role, after the check.
  await requireFulfilmentPage("/admin/redemptions");
  const filter = parseQueueFilter((await searchParams).status);
  const store = await getUserStore();
  const [all, people, prizes, settings] = await Promise.all([
    store.listRedemptions(),
    store.listPeople(),
    store.listPrizes({ includeHidden: true }),
    (await getPointsWriter()).getSettings(),
  ]);
  const waiting = filter === "needs-action" || filter === "in-progress";
  const shown = all
    .filter((r) => inFilter(r, filter))
    // Oldest first while something is waiting, so nothing waits forever; newest first otherwise.
    .sort((a, b) => (waiting ? a.requestedAt.getTime() - b.requestedAt.getTime() : b.requestedAt.getTime() - a.requestedAt.getTime()));
  const peopleById = new Map(people.map((p) => [p.id, p]));
  const prizesById = new Map(prizes.map((p) => [p.id, p]));
  const count = (f: QueueFilter) => all.filter((r) => inFilter(r, f)).length;
  const timeZone = appTimezone();
  const tremendousOn = providerFor({ type: "gift_card" }).id === "tremendous";
  const auto = autoApproval(settings, { type: "premium_gift" });
  const cards = autoApproval(settings, { type: "gift_card" });
  const singleStatus = !(QUEUE_FILTERS as readonly string[]).includes(filter);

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
              {" "}Physical gifts still need to be ordered.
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
          <table className="redemption-table">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Prize</th>
                <th scope="col" className="num">
                  Points
                </th>
                <th scope="col">Status</th>
                <th scope="col">Requested</th>
                <th scope="col">Next step</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <Row key={r.id} r={r} person={peopleById.get(r.personId)} prize={prizesById.get(r.prizeId)} timeZone={timeZone} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
