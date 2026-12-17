import type { Metadata } from "next";
import Link from "next/link";
import { Header } from "@/components/Header";
import { AwardItem, buildKudosContext, KudosList, VisitorItem } from "@/components/KudosItem";
import { giverAwards } from "@/lib/awards/give";
import { StatTile } from "@/components/StatTile";
import { isAdminUser, requireUserPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { memberSurveys } from "@/lib/surveys/member";
import { rewardLine } from "@/lib/surveys/rules";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Feedback" };

const LIMIT = 20;

/**
 * Feedback: surveys to answer (and the ones you finished, without answers) while surveys are on,
 * then the kudos you've received and given, newest first.
 */
export default async function FeedbackPage({ searchParams }: { searchParams?: Promise<{ survey?: string; points?: string }> } = {}) {
  const user = await requireUserPage("/feedback");
  const store = await getUserStore();
  const [me, people, config, isAdmin, cardTypes, surveysConfig] = await Promise.all([
    user.email ? store.getPersonByEmail(user.email) : Promise.resolve(null),
    store.listPeople(),
    store.getPointsConfig(),
    isAdminUser(user),
    store.listKudosTypes({ includeInactive: true }).catch(() => []),
    store.getSurveysConfig().catch(() => ({ surveysEnabled: false, minResponses: 3 })),
  ]);
  const showSurveys = surveysConfig.surveysEnabled && me !== null;
  const [received, given, counts, surveys, awardsReceived, awards, canGiveAwards, visitorNotes] = await Promise.all([
    me ? store.listKudos({ receivedBy: me.id, limit: LIMIT }) : Promise.resolve([]),
    me ? store.listKudos({ givenBy: me.id, limit: LIMIT }) : Promise.resolve([]),
    me ? store.kudosCounts(me.id) : Promise.resolve({ received: 0, given: 0, givers: 0 }),
    showSurveys ? memberSurveys(store, me.id).catch(() => null) : Promise.resolve(null),
    // Before the awards migration: none.
    me ? store.listAwardGrants({ recipientId: me.id, limit: LIMIT }).catch(() => []) : Promise.resolve([]),
    store.listAwards({ includeArchived: true }).catch(() => []),
    me ? giverAwards(store, me, new Date(), appTimezone()).then((g) => g.awards.length > 0, () => false) : Promise.resolve(false),
    // Approved notes from visitors (QR codes) about them (before the QR migration: none).
    me ? store.listVisitorRecognitions({ recipientId: me.id, limit: LIMIT }).catch(() => []) : Promise.resolve([]),
  ]);
  const awardById = new Map(awards.map((a) => [a.id, a]));
  const flash = (await searchParams) ?? {};
  const earned = Number(flash.points);
  const ctx = buildKudosContext(people, appTimezone(), new Date(), { types: cardTypes, imageUrl: (t) => store.kudosTypeImageUrl(t) });

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} points={config} />
      <main className="page">
        <h1>Feedback</h1>
        {!me ? <div className="notice">We couldn&apos;t match your sign-in email to a teammate, so there&apos;s nothing to show.</div> : null}
        {surveys ? (
          <section className="card" id="surveys">
            <h2>Surveys</h2>
            {flash.survey === "done" ? (
              <p className="notice" role="status">
                Thanks! Your answers are in.{config.pointsEnabled && Number.isInteger(earned) && earned > 0 ? ` ${earned.toLocaleString("en-US")} points added to your balance.` : ""}
              </p>
            ) : flash.survey === "already" ? (
              <p className="notice" role="status">
                You&apos;d already answered that survey, so nothing changed.
              </p>
            ) : null}
            {surveys.open.length === 0 ? (
              <p className="muted small">No surveys to answer right now. New ones arrive in your Slack DMs, and show here too.</p>
            ) : (
              <ul className="survey-list">
                {surveys.open.map((s) => {
                  const reward = rewardLine(s.rewardPoints, config.pointsEnabled);
                  return (
                    <li key={s.roundId}>
                      <span>
                        <strong>{s.title}</strong>
                        <span className="muted small">
                          {" "}
                          · open until {formatDate(new Date(s.closesAt.getTime() - 1), appTimezone())}
                          {reward ? ` · ${reward}` : ""}
                        </span>
                      </span>
                      <Link className="button" href={`/feedback/surveys/${s.roundId}`}>
                        Answer
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
            {surveys.done.length > 0 ? (
              <details>
                <summary className="small">Surveys you answered ({surveys.done.length})</summary>
                <ul className="survey-list small">
                  {surveys.done.map((s) => (
                    <li key={s.roundId}>
                      <span>{s.title}</span>
                      <span className="muted">Answered {formatDate(s.completedAt, appTimezone())}</span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </section>
        ) : null}
        {awardsReceived.length > 0 || canGiveAwards ? (
          <section className="card" id="awards">
            <div className="toolbar">
              <h2>Awards you received</h2>
              {canGiveAwards ? (
                <div className="toolbar-end">
                  <Link className="button" href="/awards/give">
                    Give an award
                  </Link>
                </div>
              ) : null}
            </div>
            {awardsReceived.length === 0 ? (
              <p className="muted empty">No awards yet.</p>
            ) : (
              <ul className="kudos-list">
                {awardsReceived.map((g) => (
                  <AwardItem key={g.id} grant={g} award={awardById.get(g.awardId)} ctx={ctx} />
                ))}
              </ul>
            )}
          </section>
        ) : null}
        {visitorNotes.length > 0 ? (
          <section className="card" id="visitors">
            <h2>Notes from visitors</h2>
            <p className="muted small">Customers and visitors who thanked you through a Kudos QR code, shared after a quick review.</p>
            <ul className="kudos-list">
              {visitorNotes.map((n) => (
                <VisitorItem key={n.id} note={n} ctx={ctx} />
              ))}
            </ul>
          </section>
        ) : null}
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
