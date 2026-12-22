import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Avatar } from "@/components/Avatar";
import { Header } from "@/components/Header";
import { appTimezone } from "@/lib/config";
import { monthWindow } from "@/lib/points/math";
import { getShopContext } from "@/lib/shop/context";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Leaderboard" };

const MEDALS = ["🥇", "🥈", "🥉"];
const LEADERBOARD_SIZE = 20;

export default async function LeaderboardPage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const { user, store, me, isAdmin, config, sidebar } = await getShopContext("/leaderboard");
  if (!config.pointsEnabled || !config.leaderboardEnabled) notFound();

  const allTime = (await searchParams).range === "all";
  const month = monthWindow(new Date(), appTimezone());
  const [rows, people] = await Promise.all([
    store.pointsLeaderboard({ ...(allTime ? {} : { from: month.start, to: month.end }), limit: LEADERBOARD_SIZE }),
    store.listPeople(),
  ]);
  const byId = new Map(people.map((p) => [p.id, p]));
  const monthName = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(month.startDate.year, month.startDate.month - 1, 1)),
  );

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} sidebar={sidebar} points={config} />
      <main className="page narrow-page">
        <div className="toolbar">
          <h1>Leaderboard</h1>
          <div className="segmented" role="group" aria-label="Time range">
            <Link href="/leaderboard" className={allTime ? "segment" : "segment selected"} aria-current={allTime ? undefined : "true"}>
              {allTime ? "" : "✓ "}
              {monthName}
            </Link>
            <Link href="/leaderboard?range=all" className={allTime ? "segment selected" : "segment"} aria-current={allTime ? "true" : undefined}>
              {allTime ? "✓ " : ""}All time
            </Link>
          </div>
        </div>
        <p className="muted">Points received with kudos from teammates{allTime ? "" : " this month"}. Admin adjustments don&apos;t count.</p>
        <section className="card">
          {rows.length === 0 ? (
            <p className="muted empty">No points given {allTime ? "yet" : "this month yet"}. Add some to your next kudos!</p>
          ) : (
            <ol className="leaderboard">
              {rows.map((r, i) => {
                const person = byId.get(r.personId);
                return (
                  <li key={r.personId} className={person?.id === me?.id ? "leader-row me" : "leader-row"}>
                    <span className="rank" aria-label={`Rank ${i + 1}`}>
                      {MEDALS[i] ?? i + 1}
                    </span>
                    {person ? <Avatar person={person} size={36} /> : null}
                    <span className="leader-name">
                      <strong>{person?.realName ?? person?.displayName ?? "A teammate"}</strong>
                      {person?.title ? <span className="muted small">{person.title}</span> : null}
                    </span>
                    <span className="leader-points">
                      <span>
                        <strong>{r.earned.toLocaleString("en-US")}</strong> pts
                      </span>
                      <span className="muted small">
                        from {r.givers} {r.givers === 1 ? "person" : "people"}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </main>
    </>
  );
}
