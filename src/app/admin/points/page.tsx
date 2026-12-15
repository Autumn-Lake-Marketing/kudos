import type { Metadata } from "next";
import { rateRuleText } from "@/lib/points/amounts";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { BulkPointsForm } from "@/components/admin/BulkPointsForm";
import { StatTile } from "@/components/StatTile";
import { canManageGiving } from "@/lib/auth/authorize";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import type { LedgerEntry, Person, Redemption } from "@/lib/domain/types";
import { formatDateTime } from "@/lib/format";
import {
  ALLOWANCE_PERIODS,
  allowanceWindow,
  countedGiving,
  effectiveGiving,
  GIVING_MODE_LABELS,
  PERIOD_NAMES,
  periodPhrase,
  SUPER_ADMIN_HELP,
  UNLIMITED_GIVING_TEXT,
  type EffectiveGiving,
} from "@/lib/points/giving";
import { allowanceSummary, formatUsd, monthWindow, spendEstimate, totalOf, type AllowanceSummary } from "@/lib/points/math";
import { formatCalendarDate } from "@/lib/time/zoned";
import { rewardLabels } from "@/lib/surveys/ledger";
import { adjustPointsAction, bulkAdjustPointsAction, resetAllowancesAction, savePersonGivingAction } from "../points-actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Points" };

const RECENT = 40;
/** Above this many never-reset manual givers, all gives are read in one query instead. */
const MAX_OWN_GIVE_READS = 10;

const TABS = [
  { id: "balances", label: "Balances", help: "What everyone has, and the latest points activity." },
  { id: "give", label: "Give points", help: "Add or take away points for one person or many at once." },
  { id: "who", label: "Who can give", help: "Turn giving on or off per person, and set their own allowance." },
] as const;
type Tab = (typeof TABS)[number]["id"];
const KIND_LABELS: Record<LedgerEntry["kind"], string> = { give: "Kudos points", hold: "Hold", release: "Returned", spend: "Spent", adjust: "Adjustment", reward: "Reward" };

function detail(e: LedgerEntry, people: Map<string, Person>, redemptions: Map<string, Redemption>, rewards: Map<string, string>): string {
  if (e.kind === "give") return `from ${people.get(e.giverId ?? "")?.displayName ?? "someone"}`;
  // "Survey reward: <title>" (the entry says only which round and how many points).
  if (e.kind === "reward") return rewards.get(e.id) ?? "Reward";
  if (e.kind === "adjust") return `${e.reason ?? ""}${e.createdBy ? ` (by ${e.createdBy})` : ""}`;
  const r = redemptions.get(e.redemptionId ?? "");
  return r ? `${r.prizeName}${r.optionLabel ? ` · ${r.optionLabel}` : ""}` : "";
}

/** "35 / 100 this month · resets Dec 1", "Unlimited points to give" for a super admin, or null when giving is off. */
function usedText(a: AllowanceSummary | null): string | null {
  if (!a) return null;
  if (a.unlimited) return UNLIMITED_GIVING_TEXT;
  return `${a.used} / ${a.allowance} ${periodPhrase(a.period)} · ${a.resetsOn ? `resets ${formatCalendarDate(a.resetsOn)}` : "resets when you reset it"}`;
}

/**
 * One person's giving switch, amount and reset period (blank = the company default). `own`: the
 * same without the company giving mode, so a member's form in admin-only mode shows (and keeps)
 * what applies to them in Everyone point giving. Super admins and owners only (the tab isn't shown
 * to regular admins).
 */
function GivingRow({
  person,
  giving,
  own,
  allowance,
  defaults,
}: {
  person: Person;
  giving: EffectiveGiving;
  own: EffectiveGiving;
  allowance: AllowanceSummary | null;
  defaults: { amount: number; period: string };
}) {
  const used = usedText(allowance);
  // A super admin: no switch, amount or period applies (they're kept for if their role changes).
  if (giving.unlimited) {
    return (
      <li className="person-row giving-row">
        <div>
          <strong>{person.realName ?? person.displayName}</strong>
          <span className="pill super-admin">Super admin</span>
          <p className="muted small">
            {UNLIMITED_GIVING_TEXT}. {SUPER_ADMIN_HELP}
          </p>
        </div>
        <p className="muted small">
          Roles are set in <Link href="/admin/people">People</Link>.
        </p>
      </li>
    );
  }
  const summary = giving.adminsOnly
    ? "Giving off: admin-only point giving is on (members still send kudos without points)"
    : `${giving.canGive ? `Giving on · ${used}` : "Giving off: no allowance or points picker; kudos still work"}${giving.own.canGive ? "" : " (company default)"}`;
  return (
    <li className="person-row giving-row">
      <div>
        <strong>{person.realName ?? person.displayName}</strong>
        {giving.role === "admin" ? <span className="pill admin">Admin</span> : null}
        <p className="muted small">{summary}</p>
        {giving.adminsOnly ? <p className="muted small">Their settings here apply with everyone point giving.</p> : null}
      </div>
      <div className="giving-actions">
        <ActionForm action={savePersonGivingAction} submitLabel="Save" variant="secondary" className="inline-form">
          <input type="hidden" name="personId" value={person.id} />
          <label className="check">
            <input type="checkbox" name="canGive" defaultChecked={own.canGive} /> Giving on
          </label>
          <span className="giving-fields">
            <label className="field">
              <span>Points per reset</span>
              <input
                name="allowance"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                defaultValue={own.own.allowance ? String(own.allowance) : ""}
                placeholder={`${defaults.amount} (default)`}
              />
            </label>
            <label className="field">
              <span>Resets</span>
              <select name="resetPeriod" defaultValue={own.own.period ? own.period : ""}>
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
        {own.canGive ? (
          <ActionForm action={resetAllowancesAction} submitLabel="Reset now" variant="secondary">
            <input type="hidden" name="personId" value={person.id} />
          </ActionForm>
        ) : null}
    </div>
  </li>
  );
}

export default async function PointsAdminPage({ searchParams }: { searchParams?: Promise<{ tab?: string }> } = {}) {
  const admin = await requireAdminPage("/admin/points");
  // Giving points by hand and who can give are for super admins and owners only: a regular admin
  // gets just the balances and history (no other tabs, no read-only forms or notes).
  const canEdit = canManageGiving(admin);
  const tabs = canEdit ? TABS : TABS.filter((t) => t.id === "balances");
  const requested = (await searchParams)?.tab;
  const tab: Tab = tabs.some((t) => t.id === requested) ? (requested as Tab) : "balances";
  const store = await getUserStore();
  const timeZone = appTimezone();
  const now = new Date();
  const month = monthWindow(now, timeZone);
  // Bounded reads: balances are added up in the database, and only this month's activity, the
  // gives inside current allowance windows and the latest entries are loaded (never the whole ledger).
  const [balanceRows, people, settings, overrides, recent, monthEntries] = await Promise.all([
    store.pointsBalances(),
    store.listPeople(),
    store.getSettings(),
    store.listPersonGiving(),
    store.listLedger({ newestFirst: true, limit: RECENT }),
    store.listLedger({ kinds: ["give", "spend"], from: month.start, to: month.end }),
  ]);
  const active = people.filter((p) => p.isActive && !p.isBot);
  const peopleById = new Map(people.map((p) => [p.id, p]));
  const ownById = new Map(overrides.map((o) => [o.personId, o]));
  // A super admin flag counts only for an active teammate (not a guest), as in the database.
  const givingById = new Map(active.map((p) => [p.id, effectiveGiving(settings, countedGiving(p, ownById.get(p.id)))]));
  // The same without the company giving mode: what a member's own settings are (the form edits these).
  const ownGivingById = new Map(active.map((p) => [p.id, effectiveGiving({ ...settings, givingMode: "everyone" }, countedGiving(p, ownById.get(p.id)))]));
  // Gives inside everyone's current allowance window: one query from the earliest windowed start,
  // plus, for anyone on a manual period that was never reset (no start), just their own gives.
  // When that's more than a few people (e.g. the company default is manual), every give is read
  // once instead: their whole history counts anyway.
  const windows = active.flatMap((p) => {
    const g = givingById.get(p.id)!;
    // Super admins have no window: nothing to count.
    return g.canGive && !g.unlimited ? [{ id: p.id, start: allowanceWindow(now, timeZone, g.period, g.resetAt).start }] : [];
  });
  const since = windows.reduce<Date | undefined>((a, w) => (w.start && (!a || w.start < a) ? w.start : a), undefined);
  const unbounded = windows.filter((w) => !w.start).map((w) => w.id);
  const readAll = unbounded.length > MAX_OWN_GIVE_READS;
  const redemptionIds = [...new Set(recent.flatMap((e) => (e.redemptionId ? [e.redemptionId] : [])))];
  const [windowed, ownGives, redemptions, rewards] = await Promise.all([
    readAll ? store.listLedger({ kinds: ["give"] }) : since ? store.listLedger({ kinds: ["give"], from: since }) : Promise.resolve([]),
    readAll ? Promise.resolve([]) : Promise.all(unbounded.map((giverId) => store.listLedger({ giverId }))),
    redemptionIds.length > 0 ? store.listRedemptions({ ids: redemptionIds }) : Promise.resolve([]),
    rewardLabels(store, recent),
  ]);
  // A manual giver's recent gives are in both lists: count each entry once.
  const gives = [...new Map([...windowed, ...ownGives.flat()].map((e) => [e.id, e])).values()];
  const redemptionsById = new Map(redemptions.map((r) => [r.id, r]));
  // "used / allowance" only for people who can give ("Unlimited" for super admins).
  const allowanceById = new Map(
    active.map((p) => {
      const giving = givingById.get(p.id)!;
      return [p.id, giving.canGive ? allowanceSummary(gives, p.id, giving, now, timeZone) : null];
    }),
  );
  const balanceById = new Map(balanceRows.map((b) => [b.personId, b]));
  const balances = active
    .map((p) => {
      const { earned = 0, held = 0, spent = 0, available = 0 } = balanceById.get(p.id) ?? {};
      return { person: p, earned, held, spent, available, allowance: allowanceById.get(p.id) ?? null };
    })
    .sort((a, b) => b.available - a.available || a.person.displayName.localeCompare(b.person.displayName));
  const availableById = new Map(balances.map((b) => [b.person.id, b.available]));
  const byName = [...active].sort((a, b) => (a.realName ?? a.displayName).localeCompare(b.realName ?? b.displayName));
  const defaults = { amount: settings.monthlyAllowance, period: PERIOD_NAMES[settings.allowancePeriod] };
  const estimate = spendEstimate(monthEntries, month, settings.dollarsPerPoint);
  const outstanding = balances.reduce((n, b) => n + b.available + b.held, 0);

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

      {tabs.length > 1 ? (
        <nav className="category-tabs" aria-label="Points sections">
          {tabs.map((t) => (
            <Link key={t.id} href={`/admin/points?tab=${t.id}`} className={t.id === tab ? "chip selected" : "chip"} aria-current={t.id === tab ? "page" : undefined}>
              {t.label}
            </Link>
          ))}
        </nav>
      ) : null}
      <p className="muted small">{tabs.find((t) => t.id === tab)!.help}</p>

      {/* Every section is in the page; only the chosen one shows (links work without JavaScript). */}
      <div id="balances" className="tab-panel" hidden={tab !== "balances"}>
        <div className="stat-row">
          <StatTile label="Given this month" value={totalOf(monthEntries, "give", month).toLocaleString("en-US")} note="points, with kudos" />
          <StatTile label="Redeemed this month" value={estimate.points.toLocaleString("en-US")} note="points spent on placed orders" />
          <StatTile label="Spend estimate this month" value={formatUsd(estimate.dollars)} note={`at ${rateRuleText(settings.dollarsPerPoint) ?? "no point value"}`} />
          <StatTile label="Unspent balances" value={outstanding.toLocaleString("en-US")} note={`≈ ${formatUsd(outstanding * settings.dollarsPerPoint)} if all redeemed`} />
        </div>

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
                  <td className="num">
                    {b.allowance?.unlimited ? (
                      "Unlimited"
                    ) : b.allowance ? (
                      `${b.allowance.used} / ${b.allowance.allowance}`
                    ) : (
                      <span className="muted">Giving off</span>
                    )}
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
                  <td className="muted small">{detail(e, peopleById, redemptionsById, rewards)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">A spend turns an earlier hold into a final charge, so it doesn&apos;t lower the balance again.</p>
        </section>
      </div>

      {canEdit ? (
        <div id="give" className="tab-panel" hidden={tab !== "give"}>
          <section className="card">
            <h2>Many people at once</h2>
            <p className="muted small">Same amount and reason for everyone you pick. One ledger entry each; all of them or none.</p>
            <BulkPointsForm
              action={bulkAdjustPointsAction}
              requestKey={randomUUID()}
              superAdmin={canEdit}
              presets={settings.pointOptions}
              dollarsPerPoint={settings.dollarsPerPoint}
              people={byName.map((p) => ({ id: p.id, name: p.realName ?? p.displayName, email: p.email, available: availableById.get(p.id) ?? 0 }))}
            />
          </section>

          <section className="card">
            <h2>One person</h2>
            <p className="muted small">Quick fix for one balance. A negative number takes points away (never below zero); the reason is kept.</p>
            <ActionForm action={adjustPointsAction} submitLabel="Record adjustment" className="inline-form" resetOnSuccess requestKey={randomUUID()}>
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
        </div>
      ) : null}

      {canEdit ? (
        <div id="who" className="tab-panel" hidden={tab !== "who"}>
          <section className="card">
            <h2>Who can give points</h2>
            <p className="muted small">
              <strong>{GIVING_MODE_LABELS[settings.givingMode]}</strong>
              {settings.givingMode === "admins_only" ? ": only admins and super admins give points right now" : ""}. Company default: giving{" "}
              {settings.givingEnabledDefault ? "on" : "off"}, {settings.monthlyAllowance} points, {PERIOD_NAMES[settings.allowancePeriod].toLowerCase()} (change it
              in <Link href="/admin/settings">Settings</Link>). Blank = the default. With giving off they still send kudos and earn and spend
              points. Super admins (set in <Link href="/admin/people">People</Link>) have no allowance.
            </p>
            <ul className="people-list">
              {byName.map((p) => (
                <GivingRow
                  key={p.id}
                  person={p}
                  giving={givingById.get(p.id)!}
                  own={ownGivingById.get(p.id)!}
                  allowance={allowanceById.get(p.id) ?? null}
                  defaults={defaults}
                />
              ))}
            </ul>
          </section>
        </div>
      ) : null}
    </main>
  );
}
