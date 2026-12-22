import Link from "next/link";
import { Header } from "@/components/Header";
import { buildKudosContext, FeedList, KudosList } from "@/components/KudosItem";
import { giverAwards } from "@/lib/awards/give";
import { PointsCards } from "@/components/shop/PointsCards";
import { StatTile } from "@/components/StatTile";
import { StickySide } from "@/components/StickySide";
import { isAdminUser, requireUserPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { FEED_WINDOW, listWindow, mergeFeed, MINE_WINDOW, shownCount, showMoreHref } from "@/lib/home/feed";
import { pointsSnapshot } from "@/lib/points/service";

export const dynamic = "force-dynamic";

type HomeParams = { feed?: string; received?: string; given?: string };

export default async function HomePage({ searchParams }: { searchParams?: Promise<HomeParams> } = {}) {
  const user = await requireUserPage("/");
  const store = await getUserStore();
  const params = (await searchParams) ?? {};
  const shown = {
    feed: shownCount(params.feed, FEED_WINDOW),
    received: shownCount(params.received, MINE_WINDOW),
    given: shownCount(params.given, MINE_WINDOW),
  };
  const [me, people, latest, latestAwards, awards, config, isAdmin, cardTypes, visitors] = await Promise.all([
    user.email ? store.getPersonByEmail(user.email) : Promise.resolve(null),
    store.listPeople(),
    // One extra tells us whether there's more to show.
    store.listKudos({ limit: shown.feed + 1 }),
    // Spot awards share the team feed (before the awards migration: none).
    store.listAwardGrants({ limit: shown.feed + 1 }).catch(() => []),
    store.listAwards({ includeArchived: true }).catch(() => []),
    store.getPointsConfig(),
    // Allowlisted, or a super admin (the Admin link).
    isAdminUser(user),
    // Kudos cards (turned-off ones too: old kudos keep their card). No cards table yet: plain kudos.
    store.listKudosTypes({ includeInactive: true }).catch(() => []),
    // Approved visitors' notes share the team feed (before the QR migration: none).
    store.listVisitorRecognitions({ limit: shown.feed + 1 }).catch(() => []),
  ]);
  // Only what's shown (plus one, to know there's more) and the totals: never the whole history.
  const [received, given, counts, points, canGiveAwards] = await Promise.all([
    me ? store.listKudos({ receivedBy: me.id, limit: shown.received + 1 }) : Promise.resolve([]),
    me ? store.listKudos({ givenBy: me.id, limit: shown.given + 1 }) : Promise.resolve([]),
    me ? store.kudosCounts(me.id) : Promise.resolve({ received: 0, given: 0, givers: 0 }),
    // Points off: no balance or allowance anywhere (Phase 1 home page).
    me && config.pointsEnabled ? pointsSnapshot(store, me.id, new Date(), appTimezone(), config, config) : Promise.resolve(null),
    // "Give an award" only for someone who can give one now (a failed read only costs the button).
    me ? giverAwards(store, me, new Date(), appTimezone()).then((g) => g.awards.length > 0, () => false) : Promise.resolve(false),
  ]);
  const feed = listWindow(mergeFeed(latest, latestAwards, visitors), shown.feed, FEED_WINDOW);
  const awardById = new Map(awards.map((a) => [a.id, a]));
  const receivedList = listWindow(received, shown.received, MINE_WINDOW);
  const givenList = listWindow(given, shown.given, MINE_WINDOW);
  const ctx = buildKudosContext(people, appTimezone(), new Date(), { types: cardTypes, imageUrl: (t) => store.kudosTypeImageUrl(t) });
  const more = (key: keyof HomeParams, next: number | null, what: string) =>
    next === null ? null : (
      <p className="show-more">
        {/* No JavaScript: the browser jumps to the first new item. With it: the page stays put. */}
        <Link href={showMoreHref(params, key, next, `${key}-${shown[key] + 1}`)} scroll={false} className="button small">
          Show more <span className="visually-hidden">{what}</span>
        </Link>
      </p>
    );

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} points={config} />
      <main className="page">
        <section className="hero">
          <h1>{me ? `Hi ${me.displayName} 👋` : "Welcome to Kudos"}</h1>
          <p className="muted">
            Give kudos in Slack with <code>/kudos @teammate your message</code>, or type <code>/kudos</code> on its own to open
            the form. You can also pick <em>Give kudos</em> from any message&apos;s ⋯ menu.
          </p>
          {canGiveAwards ? (
            <p>
              <Link className="button" href="/awards/give">
                Give an award
              </Link>
            </p>
          ) : null}
        </section>

        {points ? <PointsCards balance={points.balance} allowance={points.allowance} received={points.received} /> : null}

        {!me ? (
          <div className="notice">
            {people.length === 0 && !isAdmin
              ? "You're signed in, but your email isn't in the team directory yet. Ask an admin to sync Slack users."
              : "We couldn't match your sign-in email to a teammate in Slack, so your personal kudos aren't shown."}
          </div>
        ) : (
          <div className="stat-row home-stats">
            <StatTile label="Kudos received" value={String(counts.received)} note="All time" />
            <StatTile label="Kudos given" value={String(counts.given)} note="All time" />
            <StatTile label="People who thanked you" value={String(counts.givers)} />
          </div>
        )}

        {/* Your kudos beside the team feed (on a phone: yours first). Every list starts short and grows
            with "Show more", so neither side runs far past the other. */}
        <div className={me ? "home-columns" : undefined}>
          {me ? (
            <StickySide className="home-side" aria-label="Your kudos">
              <section className="card">
                <h2>Kudos you received</h2>
                <KudosList kudos={receivedList.items} ctx={ctx} idPrefix="received" empty="No kudos yet. They'll show up here." />
                {more("received", receivedList.next, "kudos you received")}
              </section>
              <section className="card">
                <h2>Kudos you gave</h2>
                <KudosList kudos={givenList.items} ctx={ctx} idPrefix="given" empty="You haven't given kudos yet. Try /kudos in Slack!" />
                {more("given", givenList.next, "kudos you gave")}
              </section>
            </StickySide>
          ) : null}
          <section className="card home-feed" aria-labelledby="team-feed-title">
            <h2 id="team-feed-title">Team feed</h2>
            <FeedList entries={feed.items} awards={awardById} ctx={ctx} idPrefix="feed" empty="No kudos yet. Be the first with /kudos in Slack." />
            {more("feed", feed.next, "from the team feed")}
          </section>
        </div>
      </main>
    </>
  );
}
