import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { ChallengeFields } from "@/components/admin/ChallengeFields";
import { canManageGiving } from "@/lib/auth/authorize";
import { requireAdminPage } from "@/lib/auth/guards";
import { challengeDatesText } from "@/lib/challenges/form";
import { CHALLENGE_STATUS_LABELS, challengePointsLine, CLAIM_STATUS_LABELS, EVIDENCE_LABELS } from "@/lib/challenges/rules";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { groupNames } from "@/lib/groups/form";
import { adminTitleFrom } from "@/lib/meta/page-titles";
import { saveChallengeAction, setChallengeStatusAction } from "../actions";

export const dynamic = "force-dynamic";

/** The tab: its title (for an admin), else "Challenge". */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return adminTitleFrom("Challenge", async (store) => (await store.getChallenge(id))?.title);
}

/** One challenge: its details and claims, Go live / End / Archive, and the editor (every admin; points for super admins and owners). */
export default async function ChallengePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ saved?: string }> }) {
  const { id } = await params;
  const admin = await requireAdminPage(`/admin/recognition/challenges/${id}`);
  const store = await getUserStore();
  const challenge = await store.getChallenge(id);
  if (!challenge) notFound();
  const timeZone = appTimezone();
  const [groups, config, claims, people] = await Promise.all([store.listGroups(), store.getPointsConfig(), store.listChallengeClaims({ challengeIds: [challenge.id] }), store.listPeople()]);
  const byPerson = new Map(people.map((p) => [p.id, p]));
  const saved = (await searchParams)?.saved === "1";
  const points = challengePointsLine(challenge.points, config.pointsEnabled);
  const statusForm = (status: "live" | "ended" | "archived", label: string, confirm?: string, variant: "primary" | "secondary" = "secondary") => (
    <ActionForm action={setChallengeStatusAction} submitLabel={label} variant={variant} confirmText={confirm}>
      <input type="hidden" name="id" value={challenge.id} />
      <input type="hidden" name="status" value={status} />
    </ActionForm>
  );

  return (
    <main>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/admin/recognition/challenges">Challenges</Link> <span aria-hidden="true">/</span> {challenge.title}
      </nav>
      <div className="toolbar">
        <h1>{challenge.title}</h1>
        <span className={challenge.status === "live" ? "pill ok" : "pill"}>{CHALLENGE_STATUS_LABELS[challenge.status]}</span>
      </div>
      {saved ? <p className="notice success" role="status">Saved as a draft.</p> : null}
      {challenge.description ? <p className="pre-wrap">{challenge.description}</p> : null}
      <ul className="facts">
        <li>{challengeDatesText(challenge, timeZone)}</li>
        <li>For {challenge.audience === "everyone" ? "everyone" : groupNames(groups, challenge.groupIds) || (challenge.status === "archived" ? "groups since deleted" : "no groups yet")}</li>
        {points ? <li>{points}</li> : null}
        <li>
          {EVIDENCE_LABELS[challenge.evidence]}
          {challenge.evidencePrompt ? `: ${challenge.evidencePrompt}` : ""}
        </li>
        <li>
          {challenge.maxClaimsPerPerson} {challenge.maxClaimsPerPerson === 1 ? "claim" : "claims"} per person
        </li>
        <li>{challenge.announce ? (challenge.slackMessageTs ? "Announced in the kudos channel" : "Announced when it goes live") : "Not announced"}</li>
      </ul>

      <section className="card">
        <h2>Status</h2>
        {challenge.status === "draft" ? (
          <>
            <p className="muted small">Going live opens it for claims{challenge.announce ? " and posts the announcement in the kudos channel" : ""}.</p>
            {statusForm("live", "Go live", undefined, "primary")}
          </>
        ) : null}
        {challenge.status === "live" ? (
          <>
            <p className="muted small">Live since {challenge.liveAt ? formatDate(challenge.liveAt, timeZone) : "now"}. It ends on its own after its end date (the daily run), or now:</p>
            {statusForm("ended", "End now", `End “${challenge.title}” now? It stops taking claims; waiting claims can still be reviewed.`)}
          </>
        ) : null}
        {challenge.status === "ended" ? <p className="muted small">Ended {challenge.endedAt ? formatDate(challenge.endedAt, timeZone) : ""}. Waiting claims can still be reviewed.</p> : null}
        {challenge.status !== "archived" ? statusForm("archived", "Archive", `Archive “${challenge.title}”? It stops taking claims and leaves the members' Challenges page; people who claimed it still see it with their claims.`) : <p className="muted small">Archived.</p>}
      </section>

      <section className="card">
        <div className="toolbar">
          <h2>Claims ({claims.length})</h2>
          <div className="toolbar-end">
            <Link href={`/admin/recognition/claims?challenge=${challenge.id}`}>Review claims →</Link>
          </div>
        </div>
        {claims.length === 0 ? (
          <p className="muted empty">No claims yet.</p>
        ) : (
          <ul className="award-history">
            {claims.slice(0, 50).map((x) => (
              <li key={x.id}>
                <Link href={`/admin/recognition/claims/${x.id}`}>
                  <strong>{byPerson.get(x.personId)?.realName ?? byPerson.get(x.personId)?.displayName ?? "Someone"}</strong>
                </Link>
                <span className="muted small">
                  {" "}
                  · {CLAIM_STATUS_LABELS[x.status]} · {formatDate(x.createdAt, timeZone)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {challenge.status !== "archived" ? (
        <section className="card">
          <h2>Edit</h2>
          <ActionForm action={saveChallengeAction} submitLabel="Save challenge" className="settings-form">
            <ChallengeFields challenge={challenge} groups={groups} showPoints={canManageGiving(admin) && config.pointsEnabled} timeZone={timeZone} />
          </ActionForm>
        </section>
      ) : null}
    </main>
  );
}
