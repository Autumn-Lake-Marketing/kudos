import type { Metadata } from "next";
import Link from "next/link";
import { RollingNumber } from "@/components/RollingNumber";
import { RequestNotificationsCard } from "@/components/admin/RequestNotificationsCard";
import { OrderButton, vendorFor } from "@/components/admin/RedemptionActions";
import { isAdminAccess } from "@/lib/auth/authorize";
import { requireFulfilmentPage } from "@/lib/auth/guards";
import { INBOX_ROWS, loadOverview, type InboxRow } from "@/lib/admin/overview";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import type { NotificationPrefs } from "@/lib/domain/types";
import { emailStatus } from "@/lib/email/mailer";
import { formatDate } from "@/lib/format";
import { REQUESTS_HREF } from "@/lib/nav/sidebar";
import { needsAttention, primaryAction } from "@/lib/redemptions/queue";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Overview" };

/** The row's next step, in words (the buttons are on the Requests page and the request's own page). */
function nextStep({ redemption: r, prize }: InboxRow): string {
  const ctx = { vendor: vendorFor(r, prize ?? undefined)?.name ?? null, prize: prize ?? undefined, denominationId: r.denominationId };
  return primaryAction(r, ctx)?.label ?? needsAttention(r, ctx) ?? "Open it";
}

function QueueCard({ id, title, count, href, waiting, link }: { id: string; title: string; count: number; href: string; waiting: string; link: string }) {
  return (
    <section className="card overview-queue" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      {count > 0 ? (
        <p>
          <strong className="overview-count">
            <RollingNumber text={count.toLocaleString("en-US")} />
          </strong> {waiting}
        </p>
      ) : (
        <p className="muted">All caught up 🎉</p>
      )}
      <Link href={href}>{link} →</Link>
    </section>
  );
}

/**
 * Admin → Overview: the Requests inbox first (how many need action, the oldest few, and how many
 * wait for approval), then the other queues (Order queue, Challenge claims, QR inbox) and quick
 * links. Every count is read on its own; a failed read shows 0 (loadOverview()). A rewards manager
 * sees only the Requests inbox and the Order queue (the rest isn't read for them).
 */
export default async function OverviewPage() {
  const user = await requireFulfilmentPage("/admin/overview");
  const admin = isAdminAccess(user.access);
  const timeZone = appTimezone();
  const store = await getUserStore();
  const [data, me] = await Promise.all([loadOverview(store, { full: admin }), store.getPersonByEmail(user.email).catch(() => null)]);
  // Their own settings (row level security: your own row); a failed read shows the defaults.
  const defaults = { requestSlack: true, requestEmail: true, requestDigest: true };
  const prefs: Pick<NotificationPrefs, "requestSlack" | "requestEmail" | "requestDigest"> = me ? await store.getNotificationPrefs(me.id).catch(() => defaults) : defaults;

  return (
    <main>
      <h1>Overview</h1>
      <section className="card overview-inbox" aria-labelledby="inbox-title">
        <div className="toolbar">
          <h2 id="inbox-title">Requests</h2>
          <div className="toolbar-end">
            <Link className="button secondary" href={REQUESTS_HREF}>
              See all requests
            </Link>
          </div>
        </div>
        {data.needsAction > 0 ? (
          <p>
            <strong className="overview-count">
              <RollingNumber text={data.needsAction.toLocaleString("en-US")} />
            </strong>{" "}
            {data.needsAction === 1 ? "request needs action" : "requests need action"}
            {data.needsAction > INBOX_ROWS ? `; the ${INBOX_ROWS} oldest:` : "."}
          </p>
        ) : (
          <p className="muted">No requests need action. All caught up 🎉</p>
        )}
        {data.awaitingApproval > 0 ? (
          <p>
            <Link href="/admin/approvals">{data.awaitingApproval.toLocaleString("en-US")} waiting for approval →</Link>
          </p>
        ) : null}
        {data.inbox.length > 0 ? (
          <div className="table-scroll">
            <table className="redemption-table">
              <thead>
                <tr>
                  <th scope="col">Person</th>
                  <th scope="col">Reward</th>
                  <th scope="col" className="num">
                    Points
                  </th>
                  <th scope="col">Requested</th>
                  <th scope="col">Next step</th>
                </tr>
              </thead>
              <tbody>
                {data.inbox.map((row) => {
                  const r = row.redemption;
                  return (
                    <tr key={r.id}>
                      <td>
                        <strong>{row.person?.realName ?? row.person?.displayName ?? "Unknown"}</strong>
                      </td>
                      <td>
                        {r.prizeName}
                        {r.optionLabel ? <span className="muted"> · {r.optionLabel}</span> : null}
                      </td>
                      <td className="num">{r.points.toLocaleString("en-US")} pts</td>
                      <td className="muted small">{formatDate(r.requestedAt, timeZone)}</td>
                      <td>
                        {row.prize?.type === "premium_gift" && (r.status === "approved" || r.status === "ordered") ? (
                          <OrderButton request={r} />
                        ) : (
                          <Link prefetch={false} href={`/admin/redemptions/${r.id}`}>{nextStep(row)} →</Link>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <div className="overview-queues">
        <QueueCard id="orders" title="Order queue" count={data.toOrder} href="/admin/rewards/orders" waiting={data.toOrder === 1 ? "gift to order" : "gifts to order"} link="Open the Order queue" />
        {data.claimsToReview !== null ? (
          <QueueCard
            id="claims"
            title="Challenge claims"
            count={data.claimsToReview}
            href="/admin/recognition/claims"
            waiting={data.claimsToReview === 1 ? "claim to review" : "claims to review"}
            link="Review claims"
          />
        ) : null}
        {data.qrToModerate !== null ? (
          <QueueCard id="qr" title="QR inbox" count={data.qrToModerate} href="/admin/recognition/qr-inbox" waiting={data.qrToModerate === 1 ? "note to check" : "notes to check"} link="Open the QR inbox" />
        ) : null}
      </div>

      {me ? <RequestNotificationsCard prefs={prefs} emailStatus={emailStatus()} hasSlack={Boolean(me.slackUserId)} /> : null}

      {admin ? (
        <section className="card" aria-labelledby="links-title">
          <h2 id="links-title">Quick links</h2>
          <ul className="overview-links">
            <li>
              <Link href="/admin/people">People</Link>
            </li>
            <li>
              <Link href="/admin/prizes">Rewards catalogue</Link>
            </li>
            <li>
              <Link href="/admin">Analytics</Link>
            </li>
            <li>
              <Link href="/admin/settings">Settings</Link>
            </li>
          </ul>
        </section>
      ) : null}
    </main>
  );
}
