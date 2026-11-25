import Link from "next/link";
import { Header } from "@/components/Header";
import { buildKudosContext, KudosList } from "@/components/KudosItem";
import { StatTile } from "@/components/StatTile";
import { isAdminUser, requireUserPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";

export const dynamic = "force-dynamic";

const LIMIT = 20;

/**
 * Feedback (round 1): the kudos you've received and given, newest first. Surveys come in a later
 * round; the page says so.
 */
export default async function FeedbackPage() {
  const user = await requireUserPage("/feedback");
  const store = await getUserStore();
  const [me, people, config, isAdmin, cardTypes] = await Promise.all([
    user.email ? store.getPersonByEmail(user.email) : Promise.resolve(null),
    store.listPeople(),
    store.getPointsConfig(),
    isAdminUser(user),
    store.listKudosTypes({ includeInactive: true }).catch(() => []),
  ]);
  const [received, given, counts] = await Promise.all([
    me ? store.listKudos({ receivedBy: me.id, limit: LIMIT }) : Promise.resolve([]),
    me ? store.listKudos({ givenBy: me.id, limit: LIMIT }) : Promise.resolve([]),
    me ? store.kudosCounts(me.id) : Promise.resolve({ received: 0, given: 0, givers: 0 }),
  ]);
  const ctx = buildKudosContext(people, appTimezone(), new Date(), { types: cardTypes, imageUrl: (t) => store.kudosTypeImageUrl(t) });

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} points={config} />
      <main className="page">
        <h1>Feedback</h1>
        <p className="notice">Surveys are coming soon. For now, here&apos;s the recognition you&apos;ve received and given.</p>
        {!me ? <div className="notice">We couldn&apos;t match your sign-in email to a teammate, so there&apos;s nothing to show.</div> : null}
        <div className="stat-row">
          <StatTile label="Received" value={counts.received.toLocaleString("en-US")} note={`From ${counts.givers.toLocaleString("en-US")} ${counts.givers === 1 ? "person" : "people"}`} />
          <StatTile label="Given" value={counts.given.toLocaleString("en-US")} note="Kudos you sent" />
        </div>
        <div className="columns">
          <section className="card">
            <h2>Received</h2>
            <KudosList kudos={received} ctx={ctx} empty="No kudos received yet." />
          </section>
          <section className="card">
            <h2>Given</h2>
            <KudosList kudos={given} ctx={ctx} empty="You haven't given kudos yet. Try /kudos in Slack." />
          </section>
        </div>
        {config.pointsEnabled && config.leaderboardEnabled ? (
          <p className="small">
            <Link href="/leaderboard">See the points leaderboard →</Link>
          </p>
        ) : null}
      </main>
    </>
  );
}
