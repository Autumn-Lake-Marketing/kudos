import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { DirectGiftForm } from "@/components/admin/DirectGiftForm";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { needsAnswer } from "@/lib/points/amounts";
import { ORDER_STAGE_LABELS, directGiftStage } from "@/lib/premium/queue";
import { reviewGiftAddressAction, sendDirectGiftAction } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Direct gifts" };

/**
 * Admin > Rewards > Direct gifts: send a premium gift straight to a teammate, with no
 * points spent. Enter the address, or let them confirm it in Slack. Every gift then goes through
 * the Order queue and shows in the spend report as a direct gift.
 */
export default async function DirectGiftsPage() {
  await requireAdminPage("/admin/rewards/direct-gifts");
  const store = await getUserStore();
  const [people, prizes, gifts] = await Promise.all([store.listPeople(), store.listPrizes({ includeHidden: true }), store.listDirectGifts()]);
  const teammates = people.filter((p) => p.isActive && !p.isBot && !p.isGuest);
  // Premium gifts that don't need a size (this form doesn't ask for one; the same goes for apparel).
  const sendable = prizes.filter((p) => !p.isArchived && p.type === "premium_gift" && !needsAnswer(p));
  const byId = new Map(people.map((p) => [p.id, p]));
  const timeZone = appTimezone();

  return (
    <main>
      <h1>Direct gifts</h1>
      <p className="muted">
        Send a gift straight to someone, no points needed (a thank-you, a milestone, a welcome). It goes into the Order queue like any other
        gift. Drafts and gifts hidden for stock can be sent too.
      </p>

      <section className="card">
        <h2>Send a gift</h2>
        <DirectGiftForm
          action={sendDirectGiftAction}
          review={reviewGiftAddressAction}
          requestKey={randomUUID()}
          teammates={teammates.map((p) => ({ id: p.id, name: p.realName ?? p.displayName }))}
          gifts={sendable.map((p) => ({ id: p.id, name: `${p.name}${p.isPublished ? "" : " (draft)"}` }))}
        />
      </section>

      <section className="card">
        <h2>Sent</h2>
        {gifts.length === 0 ? (
          <p className="muted">No direct gifts yet.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Gift</th>
                  <th scope="col">To</th>
                  <th scope="col">From</th>
                  <th scope="col">Sent</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {gifts.map((g) => {
                  const stage = directGiftStage(g);
                  const to = byId.get(g.personId);
                  return (
                    <tr key={g.id}>
                      <td>
                        <strong>{g.prizeName}</strong>
                        {g.note ? <span className="muted small block">“{g.note}”</span> : null}
                      </td>
                      <td>{to?.realName ?? to?.displayName ?? "Unknown"}</td>
                      <td className="small">{g.sentBy}</td>
                      <td className="small muted">{formatDate(g.createdAt, timeZone)}</td>
                      <td>
                        <span className="pill">{stage ? ORDER_STAGE_LABELS[stage] : "Cancelled"}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="small">
          <Link href="/admin/rewards/orders?stage=all">Open the Order queue →</Link>
        </p>
      </section>
    </main>
  );
}
