import { ActionForm } from "@/components/ActionForm";
import { StatTile } from "@/components/StatTile";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import type { LedgerEntry, Person, Redemption } from "@/lib/domain/types";
import { formatDateTime } from "@/lib/format";
import { ALLOWANCE_PERIODS, effectiveGiving, PERIOD_NAMES, periodPhrase, type EffectiveGiving } from "@/lib/points/giving";
import { allowanceSummary, balanceOf, formatUsd, monthWindow, spendEstimate, totalOf, type AllowanceSummary } from "@/lib/points/math";
import { formatCalendarDate } from "@/lib/time/zoned";
import { adjustPointsAction, resetAllowancesAction, savePersonGivingAction } from "../points-actions";

export const dynamic = "force-dynamic";

const RECENT = 40;
const KIND_LABELS: Record<LedgerEntry["kind"], string> = { give: "Kudos points", hold: "Hold", release: "Returned", spend: "Spent", adjust: "Adjustment" };

function detail(e: LedgerEntry, people: Map<string, Person>, redemptions: Map<string, Redemption>): string {
  if (e.kind === "give") return `from ${people.get(e.giverId ?? "")?.displayName ?? "someone"}`;
  if (e.kind === "adjust") return `${e.reason ?? ""}${e.createdBy ? ` (by ${e.createdBy})` : ""}`;
  const r = redemptions.get(e.redemptionId ?? "");
  return r ? `${r.prizeName}${r.optionLabel ? ` · ${r.optionLabel}` : ""}` : "";
}

/** "35 / 100 this month · resets Dec 1", or null when giving is off. */
function usedText(a: AllowanceSummary | null): string | null {
  if (!a) return null;
  return `${a.used} / ${a.allowance} ${periodPhrase(a.period)} · ${a.resetsOn ? `resets ${formatCalendarDate(a.resetsOn)}` : "resets when you reset it"}`;
}

/** One person's giving switch, amount and reset period (blank = the company default). */
function GivingRow({ person, giving, allowance, defaults }: { person: Person; giving: EffectiveGiving; allowance: AllowanceSummary | null; defaults: { amount: number; period: string } }) {
  const used = usedText(allowance);
  return (
    <li className="person-row giving-row">
      <div>
        <strong>{person.realName ?? person.displayName}</strong>
        <p className="muted small">
          {giving.canGive ? `Giving on · ${used}` : "Giving off: no allowance or points picker; kudos still work"}
          {giving.own.canGive ? "" : " (company default)"}
        </p>
      </div>
      <div className="giving-actions">
        <ActionForm action={savePersonGivingAction} submitLabel="Save" variant="secondary" className="inline-form">
          <input type="hidden" name="personId" value={person.id} />
          <label className="check">
            <input type="checkbox" name="canGive" defaultChecked={giving.canGive} /> Giving on
          </label>
          <span className="giving-fields">
            <label className="field">
              <span>Points per reset</span>
              <input
                name="allowance"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                defaultValue={giving.own.allowance ? String(giving.allowance) : ""}
                placeholder={`${defaults.amount} (default)`}
              />
            </label>
            <label className="field">
              <span>Resets</span>
              <select name="resetPeriod" defaultValue={giving.own.period ? giving.period : ""}>
                <option value="">Default ({defaults.period})</option>
                {ALLOWANCE_PERIODS.map((p) => (
                  <option key={p} value={p}>
                    {PERIOD_NAMES[p]}
                  </option>
                ))}
              </select>
            </label>
          </span>
        </ActionForm>
        {giving.canGive ? (
          <ActionForm action={resetAllowancesAction} submitLabel="Reset now" variant="secondary">
            <input type="hidden" name="personId" value={person.id} />
          </ActionForm>
        ) : null}
      </div>
    </li>
  );
}

export default async function PointsAdminPage() {
  await requireAdminPage("/admin/points");
  const store = await getUserStore();
  const [ledger, people, redemptions, settings, overrides] = await Promise.all([
    store.listLedger(),
    store.listPeople(),
    store.listRedemptions(),
    store.getSettings(),
    store.listPersonGiving(),
  ]);
  const timeZone = appTimezone();
  const now = new Date();
  const month = monthWindow(now, timeZone);
  const active = people.filter((p) => p.isActive && !p.isBot);
  const peopleById = new Map(people.map((p) => [p.id, p]));
  const redemptionsById = new Map(redemptions.map((r) => [r.id, r]));
  const ownById = new Map(overrides.map((o) => [o.personId, o]));
  const givingById = new Map(active.map((p) => [p.id, effectiveGiving(settings, ownById.get(p.id))]));
  // "used / allowance" only for people who can give.
  const allowanceById = new Map(
    active.map((p) => {
      const giving = givingById.get(p.id)!;
      return [p.id, giving.canGive ? allowanceSummary(ledger, p.id, giving, now, timeZone) : null];
    }),
  );
  const balances = active
    .map((p) => ({ person: p, ...balanceOf(ledger, p.id), allowance: allowanceById.get(p.id) ?? null }))
    .sort((a, b) => b.available - a.available || a.person.displayName.localeCompare(b.person.displayName));
  const byName = [...active].sort((a, b) => (a.realName ?? a.displayName).localeCompare(b.realName ?? b.displayName));
  const defaults = { amount: settings.monthlyAllowance, period: PERIOD_NAMES[settings.allowancePeriod] };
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
        <ActionForm action={adjustPointsAction} submitLabel="Record adjustment" className="inline-form" resetOnSuccess>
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
            <input name="amount" required inputMode="numeric" pattern="[\+\-]?[0-9]+" placeholder="e.g. 50 or -20" />
          </label>
          <label className="field grow">
            <span>Reason</span>
            <input name="reason" required minLength={3} maxLength={500} placeholder="e.g. Prize never arrived, points back" />
          </label>
        </ActionForm>
      </section>

      <section className="card">
        <h2>Who can give points</h2>
        <p className="muted small">
          Company default: giving {settings.givingEnabledDefault ? "on" : "off"}, {settings.monthlyAllowance} points,{" "}
          {PERIOD_NAMES[settings.allowancePeriod].toLowerCase()} (change it in Settings). Leave a field blank to use the default; switching
          someone to Manual starts their allowance fresh. People with giving off can still send kudos and earn and spend points; they
          just can&apos;t add points to kudos.
        </p>
        <ul className="people-list">
          {byName.map((p) => (
            <GivingRow key={p.id} person={p} giving={givingById.get(p.id)!} allowance={allowanceById.get(p.id) ?? null} defaults={defaults} />
          ))}
        </ul>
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
              <th className="num">Given (this period)</th>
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
                <td className="num">{b.allowance ? `${b.allowance.used} / ${b.allowance.allowance}` : <span className="muted">Giving off</span>}</td>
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
