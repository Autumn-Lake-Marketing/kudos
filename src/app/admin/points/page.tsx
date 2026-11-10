import { ActionForm } from "@/components/ActionForm";
import { StatTile } from "@/components/StatTile";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import type { LedgerEntry, Person, Redemption } from "@/lib/domain/types";
import { formatDateTime } from "@/lib/format";
import { allowanceUsed, balanceOf, formatUsd, monthWindow, spendEstimate, totalOf } from "@/lib/points/math";
import { adjustPointsAction } from "../points-actions";

export const dynamic = "force-dynamic";

const RECENT = 40;
const KIND_LABELS: Record<LedgerEntry["kind"], string> = { give: "Kudos points", hold: "Hold", release: "Returned", spend: "Spent", adjust: "Adjustment" };

function detail(e: LedgerEntry, people: Map<string, Person>, redemptions: Map<string, Redemption>): string {
  if (e.kind === "give") return `from ${people.get(e.giverId ?? "")?.displayName ?? "someone"}`;
  if (e.kind === "adjust") return `${e.reason ?? ""}${e.createdBy ? ` (by ${e.createdBy})` : ""}`;
  const r = redemptions.get(e.redemptionId ?? "");
  return r ? `${r.prizeName}${r.optionLabel ? ` · ${r.optionLabel}` : ""}` : "";
}

export default async function PointsAdminPage() {
  await requireAdminPage("/admin/points");
  const store = await getUserStore();
  const [ledger, people, redemptions, settings] = await Promise.all([store.listLedger(), store.listPeople(), store.listRedemptions(), store.getSettings()]);
  const timeZone = appTimezone();
  const month = monthWindow(new Date(), timeZone);
  const active = people.filter((p) => p.isActive && !p.isBot);
  const peopleById = new Map(people.map((p) => [p.id, p]));
  const redemptionsById = new Map(redemptions.map((r) => [r.id, r]));
  const balances = active
    .map((p) => ({ person: p, ...balanceOf(ledger, p.id), givenThisMonth: allowanceUsed(ledger, p.id, month) }))
    .sort((a, b) => b.available - a.available || a.person.displayName.localeCompare(b.person.displayName));
  const estimate = spendEstimate(ledger, month, settings.dollarsPerPoint);
  const outstanding = balances.reduce((n, b) => n + b.available + b.held, 0);
  const recent = [...ledger].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, RECENT);

  return (
    <main>
      <div className="toolbar">
        <h1>Points</h1>
        <div className="toolbar-end">
          <a className="button secondary" href="/admin/export/ledger">
            Export ledger CSV
          </a>
          <a className="button ghost" href="/admin/export/redemptions">
            Export redemptions CSV
          </a>
        </div>
      </div>
      {!settings.pointsEnabled ? <p className="notice">Points are turned off in Settings, so teammates don&apos;t see any of this right now.</p> : null}

      <div className="stat-row">
        <StatTile label="Given this month" value={totalOf(ledger, "give", month).toLocaleString("en-US")} note="points, with kudos" />
        <StatTile label="Redeemed this month" value={estimate.points.toLocaleString("en-US")} note="points spent on placed orders" />
        <StatTile label="Spend estimate this month" value={formatUsd(estimate.dollars)} note={`at ${formatUsd(settings.dollarsPerPoint)} a point`} />
        <StatTile label="Unspent balances" value={outstanding.toLocaleString("en-US")} note={`≈ ${formatUsd(outstanding * settings.dollarsPerPoint)} if all redeemed`} />
      </div>

      <section className="card">
        <h2>Manual adjustment</h2>
        <p className="muted small">
          Adds an <em>adjust</em> entry to the ledger (it&apos;s never edited or deleted). Use a negative number to take points away; a
          balance can&apos;t go below zero. A reason is required and kept with the entry.
        </p>
        <ActionForm action={adjustPointsAction} submitLabel="Record adjustment" className="inline-form">
          <label className="field">
            <span>Person</span>
            <select name="personId" required defaultValue="">
              <option value="" disabled>
                Pick someone
              </option>
              {active.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.realName ?? p.displayName}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Points (+ or −)</span>
            <input name="amount" required inputMode="numeric" pattern="[+-]?[0-9]+" placeholder="e.g. 50 or -20" />
          </label>
          <label className="field grow">
            <span>Reason</span>
            <input name="reason" required minLength={3} maxLength={500} placeholder="e.g. Prize never arrived, points back" />
          </label>
        </ActionForm>
      </section>

      <section className="card">
        <h2>Balances</h2>
        <table>
          <thead>
            <tr>
              <th>Person</th>
              <th className="num">Earned</th>
              <th className="num">On hold</th>
              <th className="num">Spent</th>
              <th className="num">Available</th>
              <th className="num">Given this month</th>
            </tr>
          </thead>
          <tbody>
            {balances.map((b) => (
              <tr key={b.person.id}>
                <td>{b.person.realName ?? b.person.displayName}</td>
                <td className="num">{b.earned}</td>
                <td className="num">{b.held}</td>
                <td className="num">{b.spent}</td>
                <td className="num">
                  <strong>{b.available}</strong>
                </td>
                <td className="num">
                  {b.givenThisMonth} / {settings.monthlyAllowance}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card">
        <h2>Recent ledger entries</h2>
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Kind</th>
              <th>Person</th>
              <th className="num">Points</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {recent.map((e) => (
              <tr key={e.id}>
                <td>{formatDateTime(e.createdAt, timeZone)}</td>
                <td>{KIND_LABELS[e.kind]}</td>
                <td>{peopleById.get(e.personId)?.displayName ?? "Unknown"}</td>
                <td className="num">{e.kind === "hold" ? `−${e.amount}` : e.kind === "spend" ? `${e.amount} final` : e.amount > 0 ? `+${e.amount}` : e.amount}</td>
                <td className="muted small">{detail(e, peopleById, redemptionsById)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">A spend turns an earlier hold into a final charge, so it doesn&apos;t lower the balance again.</p>
      </section>
    </main>
  );
}
