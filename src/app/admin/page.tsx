import { rateRuleText } from "@/lib/points/amounts";
import Link from "next/link";
import { BarList } from "@/components/charts/BarList";
import { ColumnChart } from "@/components/charts/ColumnChart";
import { Meter } from "@/components/charts/Meter";
import { StatTile } from "@/components/StatTile";
import { anyTemplateUsed, kudosByPerson, kudosByTemplate, kudosPerWeek, participation, recognitionCounts } from "@/lib/analytics/analytics";
import { weekAxis } from "@/lib/analytics/axis";
import { DEFAULT_RANGE, parseRange, rangeById, RANGES, rangeWeeks } from "@/lib/analytics/ranges";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { percent } from "@/lib/format";
import { formatUsd, monthWindow, spendEstimate, totalOf } from "@/lib/points/math";
import { formatCalendarDate } from "@/lib/time/zoned";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ range?: string | string[]; weeks?: string | string[] }> }) {
  await requireAdminPage("/admin");
  // `?range=6m`; old `?weeks=N` links still work (see parseRange()).
  const selected = rangeById(parseRange(await searchParams) ?? DEFAULT_RANGE);
  const period = selected.label.toLowerCase();
  const timeZone = appTimezone();
  const weeks = rangeWeeks(selected.id, new Date(), timeZone);

  const store = await getUserStore();
  const range = { start: weeks[0]!.start, end: weeks[weeks.length - 1]!.end };
  const month = monthWindow(new Date(), timeZone);
  const [kudos, people, templates, settings, grants, completed, waitingClaims, qr] = await Promise.all([
    store.listKudos({ from: range.start, to: range.end }),
    store.listPeople(),
    store.listTemplates({ includeInactive: true }),
    store.getSettings(),
    // Spot awards and challenges in the range (before their migration: none).
    store.listAwardGrants({ from: range.start, to: range.end }).catch(() => []),
    store.listChallengeClaims({ statuses: ["approved"], reviewedFrom: range.start, reviewedTo: range.end }).catch(() => []),
    store.listChallengeClaims({ statuses: ["submitted"] }).catch(() => []),
    // QR recognitions by mode in the range, and visitor notes waiting now (before their migration: none).
    store.qrCounts({ from: range.start, to: range.end }).catch(() => null),
  ]);
  const recognition = recognitionCounts(grants, completed, range);
  // Points analytics only when points are on (Phase 1 dashboard otherwise).
  const ledger = settings.pointsEnabled
    ? await store.listLedger({ kinds: ["give", "spend"], from: range.start < month.start ? range.start : month.start })
    : null;

  const perWeek = kudosPerWeek(kudos, weeks);
  const byTemplate = kudosByTemplate(kudos, templates);
  const byPerson = kudosByPerson(kudos, people);
  const part = participation(kudos, people);
  const recognized = byPerson.filter((p) => p.received > 0).length;
  const axis = weekAxis(perWeek.map((w) => w.week.key));
  const longDate = { month: "short", day: "numeric", year: "numeric" } as const;

  return (
    <main>
      <div className="toolbar">
        <h1>Analytics</h1>
        <div className="segmented ranges" role="group" aria-label="Time range">
          {RANGES.map((r) => (
            <Link
              key={r.id}
              href={`/admin?range=${r.id}`}
              className={r.id === selected.id ? "segment selected" : "segment"}
              aria-current={r.id === selected.id ? "true" : undefined}
            >
              {r.id === selected.id ? "✓ " : ""}
              {r.label}
            </Link>
          ))}
        </div>
        <div className="toolbar-end">
          <a className="button secondary" href={`/admin/export?range=${selected.id}`}>
            Export CSV ({period})
          </a>
          <a className="button ghost" href="/admin/export">
            Export all
          </a>
        </div>
      </div>

      <div className="stat-row">
        <StatTile label="Kudos shared" value={String(kudos.length)} note={selected.label} />
        <StatTile label="Teammates recognized" value={String(recognized)} note={`of ${part.activePeople} active`} />
        <StatTile label="Giving participation" value={percent(part.givingRate)} note={`${part.givers} of ${part.activePeople} gave kudos`} />
        <StatTile label="Average per week" value={(kudos.length / weeks.length).toFixed(1)} />
      </div>

      <div className="stat-row">
        <StatTile label="Awards given" value={recognition.awardsGiven.toLocaleString("en-US")} note={`Spot awards, ${period}`} />
        <StatTile label="Challenges completed" value={recognition.challengesCompleted.toLocaleString("en-US")} note={`Claims approved, ${period}`} />
        <StatTile label="Claims waiting" value={waitingClaims.length.toLocaleString("en-US")} note="For an admin to review now" />
      </div>

      {qr ? (
        <div className="stat-row">
          <StatTile label="QR kudos" value={qr.internal.toLocaleString("en-US")} note={`From teammates' QR codes, ${period}`} />
          <StatTile label="Visitor notes shared" value={qr.external.toLocaleString("en-US")} note={`Approved from visitors' QR codes, ${period}`} />
          <StatTile label="QR notes waiting" value={qr.waiting.toLocaleString("en-US")} note="From visitors and moderated codes, for an admin to review now" />
        </div>
      ) : null}

      {ledger ? (
        <div className="stat-row">
          <StatTile label="Points given" value={totalOf(ledger, "give", range).toLocaleString("en-US")} note={`With kudos, ${period}`} />
          <StatTile label="Points redeemed" value={totalOf(ledger, "spend", range).toLocaleString("en-US")} note={`Spent on placed orders, ${period}`} />
          <StatTile
            label="Spend estimate this month"
            value={formatUsd(spendEstimate(ledger, month, settings.dollarsPerPoint).dollars)}
            note={`Points spent this month, at ${rateRuleText(settings.dollarsPerPoint) ?? "no point value"}`}
          />
        </div>
      ) : null}

      <section className="card">
        <h2>Kudos over time</h2>
        <p className="muted small">
          Kudos shared per week, {formatCalendarDate(weeks[0]!.startDate, longDate)} to {formatCalendarDate(weeks[weeks.length - 1]!.lastDate, longDate)} (
          {timeZone}, weeks start Sunday)
        </p>
        <ColumnChart
          valueLabel="kudos"
          columns={perWeek.map((w, i) => ({
            key: w.week.key,
            label: axis[i]!.label,
            group: axis[i]!.group,
            title: `Week of ${formatCalendarDate(w.week.startDate, longDate)}`,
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
        {anyTemplateUsed(byTemplate) ? (
          <section className="card column">
            <h2>Templates used</h2>
            <p className="muted small">Kudos that started from a message template (the last one clicked), {period}.</p>
            <BarList
              valueLabel="kudos"
              rows={byTemplate.map((r) => ({
                key: r.template?.id ?? "scratch",
                label: r.template ? r.template.name : "Written from scratch",
                icon: r.template?.emoji,
                value: r.count,
              }))}
            />
          </section>
        ) : null}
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
          <div className="table-scroll">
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
          </div>
        )}
      </section>
    </main>
  );
}
