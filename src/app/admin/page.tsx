import Link from "next/link";
import { BarList } from "@/components/charts/BarList";
import { ColumnChart } from "@/components/charts/ColumnChart";
import { Meter } from "@/components/charts/Meter";
import { StatTile } from "@/components/StatTile";
import { kudosByPerson, kudosByValue, kudosPerWeek, lastWeeks, participation } from "@/lib/analytics/analytics";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { percent } from "@/lib/format";
import { formatUsd, monthWindow, spendEstimate, totalOf } from "@/lib/points/math";
import { formatCalendarDate } from "@/lib/time/zoned";

export const dynamic = "force-dynamic";

const RANGES = [4, 8, 12, 26] as const;

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ weeks?: string }> }) {
  await requireAdminPage("/admin");
  const requested = Number((await searchParams).weeks);
  const weeksCount = (RANGES as readonly number[]).includes(requested) ? requested : 8;
  const timeZone = appTimezone();
  const weeks = lastWeeks(new Date(), timeZone, weeksCount);

  const store = await getUserStore();
  const range = { start: weeks[0]!.start, end: weeks[weeks.length - 1]!.end };
  const month = monthWindow(new Date(), timeZone);
  const [kudos, people, values, settings] = await Promise.all([
    store.listKudos({ from: range.start, to: range.end }),
    store.listPeople(),
    store.listValues({ includeInactive: true }),
    store.getSettings(),
  ]);
  // Points analytics only when points are on (Phase 1 dashboard otherwise).
  const ledger = settings.pointsEnabled
    ? await store.listLedger({ kinds: ["give", "spend"], from: range.start < month.start ? range.start : month.start })
    : null;

  const perWeek = kudosPerWeek(kudos, weeks);
  const byValue = kudosByValue(kudos, values);
  const byPerson = kudosByPerson(kudos, people);
  const part = participation(kudos, people);
  const recognized = byPerson.filter((p) => p.received > 0).length;

  return (
    <main>
      <div className="toolbar">
        <h1>Analytics</h1>
        <div className="segmented" role="group" aria-label="Time range">
          {RANGES.map((n) => (
            <Link key={n} href={`/admin?weeks=${n}`} className={n === weeksCount ? "segment selected" : "segment"} aria-current={n === weeksCount ? "true" : undefined}>
              {n === weeksCount ? "✓ " : ""}Last {n} weeks
            </Link>
          ))}
        </div>
        <div className="toolbar-end">
          <a className="button secondary" href={`/admin/export?weeks=${weeksCount}`}>
            Export CSV (last {weeksCount} weeks)
          </a>
          <a className="button ghost" href="/admin/export">
            Export all
          </a>
        </div>
      </div>

      <div className="stat-row">
        <StatTile label="Kudos shared" value={String(kudos.length)} note={`Last ${weeksCount} weeks`} />
        <StatTile label="Teammates recognized" value={String(recognized)} note={`of ${part.activePeople} active`} />
        <StatTile label="Giving participation" value={percent(part.givingRate)} note={`${part.givers} of ${part.activePeople} gave kudos`} />
        <StatTile label="Average per week" value={(kudos.length / weeksCount).toFixed(1)} />
      </div>

      {ledger ? (
        <div className="stat-row">
          <StatTile label="Points given" value={totalOf(ledger, "give", range).toLocaleString("en-US")} note={`With kudos, last ${weeksCount} weeks`} />
          <StatTile label="Points redeemed" value={totalOf(ledger, "spend", range).toLocaleString("en-US")} note={`Spent on placed orders, last ${weeksCount} weeks`} />
          <StatTile
            label="Spend estimate this month"
            value={formatUsd(spendEstimate(ledger, month, settings.dollarsPerPoint).dollars)}
            note={`Points spent this month × ${formatUsd(settings.dollarsPerPoint)}`}
          />
        </div>
      ) : null}

      <section className="card">
        <h2>Kudos over time</h2>
        <p className="muted small">Kudos shared per week ({timeZone}, weeks start Sunday)</p>
        <ColumnChart
          valueLabel="kudos"
          columns={perWeek.map((w) => ({
            key: w.week.key,
            label: formatCalendarDate(w.week.startDate),
            title: `Week of ${formatCalendarDate(w.week.startDate, { month: "short", day: "numeric", year: "numeric" })}`,
            value: w.count,
          }))}
        />
        <details className="table-view">
          <summary>Show as table</summary>
          <table>
            <thead>
              <tr>
                <th>Week of</th>
                <th className="num">Kudos</th>
              </tr>
            </thead>
            <tbody>
              {perWeek.map((w) => (
                <tr key={w.week.key}>
                  <td>{w.week.key}</td>
                  <td className="num">{w.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </section>

      <div className="columns">
        <section className="card column">
          <h2>By value</h2>
          <BarList
            valueLabel="kudos"
            rows={byValue.map((r) => ({
              key: r.value?.id ?? "none",
              label: r.value ? r.value.name : "No value picked",
              icon: r.value?.emoji,
              value: r.count,
            }))}
          />
        </section>
        <section className="card column">
          <h2>Participation</h2>
          <Meter label="Gave at least one kudos" rate={part.givingRate} detail={`${part.givers} of ${part.activePeople} active teammates`} />
          <Meter label="Received at least one kudos" rate={part.receivingRate} detail={`${part.receivers} of ${part.activePeople} active teammates`} />
        </section>
      </div>

      <section className="card">
        <h2>By person</h2>
        {byPerson.length === 0 ? (
          <p className="muted empty">No kudos in this period.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Person</th>
                <th className="num">Received</th>
                <th className="num">From different people</th>
                <th className="num">Given</th>
              </tr>
            </thead>
            <tbody>
              {byPerson.map((s) => (
                <tr key={s.person.id}>
                  <td>
                    {s.person.realName ?? s.person.displayName}
                    {s.person.title ? <span className="muted small"> · {s.person.title}</span> : null}
                  </td>
                  <td className="num">{s.received}</td>
                  <td className="num">{s.distinctGivers}</td>
                  <td className="num">{s.given}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
