import type { Metadata } from "next";
import { StatTile } from "@/components/StatTile";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { rateRuleText } from "@/lib/points/amounts";
import { centsText } from "@/lib/points/premium";
import { spendReport } from "@/lib/premium/spend-report";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Spend report" };

const monthLabel = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

/**
 * Admin > Rewards > Reports: what each ordered gift was worth in points, what we actually paid,
 * the difference, and the savings against the old rewards platform's price where we know it.
 */
export default async function ReportsPage() {
  await requireAdminPage("/admin/rewards/reports");
  const store = await getUserStore();
  const [orders, redemptions, directGifts, people, sourcing, settings] = await Promise.all([
    store.listGiftOrders(),
    store.listRedemptions({ statuses: ["ordered", "shipped", "delivered"] }),
    store.listDirectGifts(),
    store.listPeople(),
    store.listPrizeSourcing(),
    store.getSettings(),
  ]);
  const timeZone = appTimezone();
  const report = spendReport({ orders, redemptions, directGifts, people, sourcing, dollarsPerPoint: settings.dollarsPerPoint, timeZone });
  const t = report.totals;

  return (
    <main>
      <div className="toolbar">
        <h1>Spend report</h1>
        <div className="toolbar-end">
          <a className="button secondary" href="/admin/export/spend">
            Export CSV
          </a>
        </div>
      </div>
      <p className="muted">
        Every gift we ordered: its points value (at {rateRuleText(settings.dollarsPerPoint) ?? "no point value"}), what we paid, and what the old rewards platform
        would have charged for the same item (its coins × $0.10), where we know it. Direct gifts spend no points.
      </p>
      <div className="stat-row">
        <StatTile label="Orders" value={t.orders.toLocaleString("en-US")} note={`${t.points.toLocaleString("en-US")} points`} />
        <StatTile label="Points value" value={centsText(t.pointsValueCents)} note="What the points are worth" />
        <StatTile label="Actually paid" value={centsText(t.actualPaidCents)} note={`Difference ${centsText(t.differenceCents)}`} />
        <StatTile label="Saved vs old platform" value={centsText(t.savingsCents)} note={`On ${t.comparedOrders} ${t.comparedOrders === 1 ? "order" : "orders"} with its price`} />
      </div>

      {report.rows.length === 0 ? (
        <p className="card muted empty">No orders yet. Orders show here once they&apos;re marked ordered in the Order queue.</p>
      ) : (
        <>
          <section className="card table-card table-scroll">
            <h2>By month</h2>
            <table>
              <thead>
                <tr>
                  <th scope="col">Month</th>
                  <th scope="col" className="num">Orders</th>
                  <th scope="col" className="num">Points value</th>
                  <th scope="col" className="num">Paid</th>
                  <th scope="col" className="num">Difference</th>
                  <th scope="col" className="num">Saved vs old platform</th>
                </tr>
              </thead>
              <tbody>
                {report.months.map((m) => (
                  <tr key={m.month}>
                    <td>{monthLabel(m.month)}</td>
                    <td className="num">{m.totals.orders}</td>
                    <td className="num">{centsText(m.totals.pointsValueCents)}</td>
                    <td className="num">{centsText(m.totals.actualPaidCents)}</td>
                    <td className="num">{centsText(m.totals.differenceCents)}</td>
                    <td className="num">{m.totals.comparedOrders ? centsText(m.totals.savingsCents) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className="card table-card table-scroll">
            <h2>Orders</h2>
            <table>
              <thead>
                <tr>
                  <th scope="col">Ordered</th>
                  <th scope="col">Gift</th>
                  <th scope="col">For</th>
                  <th scope="col" className="num">Points</th>
                  <th scope="col" className="num">Points value</th>
                  <th scope="col" className="num">Paid</th>
                  <th scope="col" className="num">Difference</th>
                  <th scope="col" className="num">Old platform</th>
                  <th scope="col" className="num">Saved</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r) => (
                  <tr key={r.orderId}>
                    <td className="small">{formatDate(r.orderedAt, timeZone)}</td>
                    <td>
                      {r.giftName}
                      {r.kind === "direct" ? <span className="pill block">Direct gift · {r.sentBy}</span> : null}
                    </td>
                    <td>{r.personName}</td>
                    <td className="num">{r.points.toLocaleString("en-US")}</td>
                    <td className="num">{centsText(r.pointsValueCents)}</td>
                    <td className="num">{centsText(r.actualPaidCents)}</td>
                    <td className="num">{centsText(r.differenceCents)}</td>
                    <td className="num">{centsText(r.compareCents)}</td>
                    <td className="num">{centsText(r.savingsCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </main>
  );
}
