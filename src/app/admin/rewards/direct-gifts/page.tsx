import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { SHIPPING_FIELDS } from "@/lib/points/catalogue";
import { ORDER_STAGE_LABELS, directGiftStage } from "@/lib/premium/queue";
import { sendDirectGiftAction } from "../actions";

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
  // Premium gifts (apparel would need a size and colour this form doesn't ask for).
  const sendable = prizes.filter((p) => !p.isArchived && p.type === "premium_gift");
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
        <ActionForm action={sendDirectGiftAction} submitLabel="Send the gift" className="settings-form" requestKey={randomUUID()} resetOnSuccess>
          <div className="form-grid">
            <label className="field">
              <span>To</span>
              <select name="personId" required defaultValue="">
                <option value="" disabled>
                  Pick a teammate
                </option>
                {teammates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.realName ?? p.displayName}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Gift</span>
              <select name="prizeId" required defaultValue="">
                <option value="" disabled>
                  Pick a gift
                </option>
                {sendable.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.isPublished ? "" : " (draft)"}
                  </option>
                ))}
              </select>
            </label>
            <label className="field full">
              <span>Note to them (optional)</span>
              <input name="note" maxLength={500} placeholder="Thanks for carrying the launch!" />
            </label>
          </div>
          <fieldset className="address-fields">
            <legend>Shipping address</legend>
            <label className="check">
              <input type="radio" name="addressMode" value="slack" defaultChecked /> Ask them in Slack (a DM with “Confirm shipping address”)
            </label>
            <label className="check">
              <input type="radio" name="addressMode" value="enter" /> I&apos;ll enter it now
            </label>
            <div className="address-grid">
              {SHIPPING_FIELDS.map((f) => (
                <label key={f.key} className={`field ${f.key === "line1" || f.key === "line2" || f.key === "name" ? "full" : ""}`}>
                  <span>{f.label}</span>
                  <input name={f.key} maxLength={f.max} autoComplete="off" type={f.key === "phone" ? "tel" : "text"} />
                </label>
              ))}
            </div>
            <p className="muted small">Used only with “I&apos;ll enter it now”.</p>
          </fieldset>
        </ActionForm>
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
