import { Header } from "@/components/Header";
import { buildKudosContext, KudosList } from "@/components/KudosItem";
import { PointsCards } from "@/components/shop/PointsCards";
import { StatTile } from "@/components/StatTile";
import { isAdminEmail } from "@/lib/auth/allowlist";
import { requireUserPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { pointsSnapshot } from "@/lib/points/service";

export const dynamic = "force-dynamic";

const FEED_LIMIT = 30;

export default async function HomePage() {
  const user = await requireUserPage("/");
  const store = await getUserStore();
  const [me, people, values, feed, config] = await Promise.all([
    user.email ? store.getPersonByEmail(user.email) : Promise.resolve(null),
    store.listPeople(),
    store.listValues({ includeInactive: true }),
    store.listKudos({ limit: FEED_LIMIT }),
    store.getPointsConfig(),
  ]);
  const [mine, points] = await Promise.all([
    me ? store.listKudos({ personId: me.id }) : Promise.resolve([]),
    // Points off: no balance or allowance anywhere (Phase 1 home page).
    me && config.pointsEnabled ? pointsSnapshot(store, me.id, new Date(), appTimezone()) : Promise.resolve(null),
  ]);
  const received = mine.filter((k) => me && k.recipientIds.includes(me.id));
  const given = mine.filter((k) => me && k.giverId === me.id);
  const ctx = buildKudosContext(people, values, appTimezone());
  const isAdmin = isAdminEmail(user.email);

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} points={config} />
      <main className="page">
        <section className="hero">
          <h1>{me ? `Hi ${me.displayName} 👋` : "Welcome to Kudos"}</h1>
          <p className="muted">
            Give kudos in Slack with <code>/kudos @teammate #value your message</code>, or pick <em>Give kudos</em> from any
            message&apos;s ⋯ menu.
          </p>
        </section>

        {points ? <PointsCards balance={points.balance} allowance={points.allowance} received={points.received} /> : null}

        {!me ? (
          <div className="notice">
            {people.length === 0 && !isAdmin
              ? "You're signed in, but your email isn't in the team directory yet. Ask an admin to sync Slack users."
              : "We couldn't match your sign-in email to a teammate in Slack, so your personal kudos aren't shown."}
          </div>
        ) : (
          <div className="stat-row">
            <StatTile label="Kudos received" value={String(received.length)} note="All time" />
            <StatTile label="Kudos given" value={String(given.length)} note="All time" />
            <StatTile label="People who thanked you" value={String(new Set(received.map((k) => k.giverId)).size)} />
          </div>
        )}

        <div className="columns">
          {me ? (
            <div className="column">
              <section className="card">
                <h2>Kudos you received</h2>
                <KudosList kudos={received.slice(0, 20)} ctx={ctx} empty="No kudos yet. They'll show up here." />
              </section>
              <section className="card">
                <h2>Kudos you gave</h2>
                <KudosList kudos={given.slice(0, 20)} ctx={ctx} empty="You haven't given kudos yet. Try /kudos in Slack!" />
              </section>
            </div>
          ) : null}
          <section className="card column">
            <h2>Team feed</h2>
            <KudosList kudos={feed} ctx={ctx} empty="No kudos yet. Be the first with /kudos in Slack." />
          </section>
        </div>
      </main>
    </>
  );
}
