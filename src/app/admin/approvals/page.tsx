import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { requireFulfilmentPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { answersText } from "@/lib/points/amounts";
import { inFilter, primaryAction } from "@/lib/redemptions/queue";
import { transitionRedemptionAction } from "../points-actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Approvals" };

/**
 * Admin → Approvals: prize requests waiting for an admin to approve or decline (the queue's
 * "requested" step, src/lib/redemptions/queue.ts). Approve here uses the same row-locked step as
 * Slack's buttons; decline (with a note) and everything else are on the request's page.
 */
export default async function ApprovalsPage() {
  // Admins and rewards managers.
  await requireFulfilmentPage("/admin/approvals");
  const store = await getUserStore();
  const [waiting, people, prizes] = await Promise.all([store.listRedemptions({ statuses: ["requested"] }), store.listPeople(), store.listPrizes({ includeHidden: true })]);
  const rows = waiting.filter((r) => inFilter(r, "requested")).sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime());
  const byPerson = new Map(people.map((p) => [p.id, p]));
  const byPrize = new Map(prizes.map((p) => [p.id, p]));
  const timeZone = appTimezone();
  return (
    <main>
      <h1>Approvals</h1>
      <p className="muted">
        Prize requests waiting for an admin, oldest first. Their points are on hold until you decide. The same requests can be approved from
        the Slack DM; whoever acts first wins and the other is told.
      </p>
      {rows.length === 0 ? (
        <p className="card muted empty">Nothing waiting. All caught up! 🎉</p>
      ) : (
        <div className="card table-card table-scroll">
          <table className="redemption-table">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Prize</th>
                <th scope="col" className="num">
                  Points
                </th>
                <th scope="col">Requested</th>
                <th scope="col">Decide</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const person = byPerson.get(r.personId);
                const action = primaryAction(r, { vendor: null, prize: byPrize.get(r.prizeId), denominationId: r.denominationId });
                return (
                  <tr key={r.id}>
                    <td>
                      <strong>{person?.realName ?? person?.displayName ?? "Unknown"}</strong>
                    </td>
                    <td>
                      {r.prizeName}
                      {r.optionLabel ? <span className="muted"> · {r.optionLabel}</span> : null}
                      {answersText(r.answers) ? <span className="muted small"> · {answersText(r.answers)}</span> : null}
                    </td>
                    <td className="num">{r.points.toLocaleString("en-US")} pts</td>
                    <td className="muted small">{formatDate(r.requestedAt, timeZone)}</td>
                    <td className="row-next">
                      {action?.kind === "transition" && action.to === "approved" ? (
                        <ActionForm action={transitionRedemptionAction} submitLabel="Approve" className="row-action">
                          <input type="hidden" name="id" value={r.id} />
                          <input type="hidden" name="to" value="approved" />
                        </ActionForm>
                      ) : null}
                      <Link href={`/admin/redemptions/${r.id}`} prefetch={false} className="small">
                        Review or decline →
                      </Link>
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
