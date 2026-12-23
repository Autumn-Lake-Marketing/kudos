import type { Metadata } from "next";
import Link from "next/link";
import { Header } from "@/components/Header";
import { ClaimList } from "@/components/ClaimList";
import { requireUserPage } from "@/lib/auth/guards";
import { pageNavigation } from "@/lib/nav/header";
import { claimable, memberChallenges, upcoming } from "@/lib/challenges/claims";
import { challengeDatesText } from "@/lib/challenges/form";
import { challengePointsLine, EVIDENCE_LABELS } from "@/lib/challenges/rules";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { withdrawClaimAction } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Challenges" };

/** Challenges: the ones open to you (claim them here or in Slack), what's coming up, and your claims. */
export default async function ChallengesPage() {
  const user = await requireUserPage("/challenges");
  const store = await getUserStore();
  const now = new Date();
  const timeZone = appTimezone();
  const person = user.email ? store.getPersonByEmail(user.email) : Promise.resolve(null);
  const [me, config, { isAdmin, sidebar }, mine] = await Promise.all([
    person,
    store.getPointsConfig(),
    pageNavigation(user),
    person.then((p) => p ? memberChallenges(store, p.id, now).catch(() => []) : []),
  ]);
  const open = claimable(mine);
  const soon = upcoming(mine, now);
  const claims = mine.flatMap((m) => m.claims).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const titles = new Map(mine.map((m) => [m.challenge.id, m.challenge.title]));
  const fileUrls = new Map<string, string>();
  await Promise.all(
    claims
      .filter((c) => c.evidencePath)
      .slice(0, 20)
      .map(async (x) => {
        const url = await store.evidenceUrl(x.evidencePath!).catch(() => null);
        if (url) fileUrls.set(x.id, url);
      }),
  );

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} sidebar={sidebar} points={config} />
      <main className="page">
        <h1>Challenges</h1>
        {!me ? <div className="notice">We couldn&apos;t match your sign-in email to a teammate, so there&apos;s nothing to show.</div> : null}
        <section className="card">
          <h2>Open to you</h2>
          {open.length === 0 ? (
            <p className="muted empty">No challenges to claim right now. New ones are announced in the kudos channel in Slack.</p>
          ) : (
            <ul className="challenge-list">
              {open.map(({ challenge: c }) => {
                const points = challengePointsLine(c.points, config.pointsEnabled);
                return (
                  <li key={c.id}>
                    <div>
                      <Link href={`/challenges/${c.id}`}>
                        <strong>{c.title}</strong>
                      </Link>
                      <p className="muted small">
                        {challengeDatesText(c, timeZone)}
                        {points ? ` · ${points}` : ""} · {EVIDENCE_LABELS[c.evidence]}
                      </p>
                    </div>
                    <Link className="button" href={`/challenges/${c.id}`}>
                      Claim
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        {soon.length > 0 ? (
          <section className="card">
            <h2>Coming up</h2>
            <ul className="challenge-list">
              {soon.map(({ challenge: c }) => (
                <li key={c.id}>
                  <div>
                    <Link href={`/challenges/${c.id}`}>
                      <strong>{c.title}</strong>
                    </Link>
                    <p className="muted small">{challengeDatesText(c, timeZone)}</p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {claims.length > 0 ? (
          <section className="card">
            <h2>Your claims ({claims.length})</h2>
            <ClaimList claims={claims} titles={titles} fileUrls={fileUrls} timeZone={timeZone} pointsEnabled={config.pointsEnabled} withdraw={withdrawClaimAction} />
          </section>
        ) : null}
      </main>
    </>
  );
}
