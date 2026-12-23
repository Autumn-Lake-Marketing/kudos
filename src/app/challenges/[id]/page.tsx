import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { ClaimList } from "@/components/ClaimList";
import { Header } from "@/components/Header";
import { requireUserPage } from "@/lib/auth/guards";
import { pageNavigation } from "@/lib/nav/header";
import { memberChallenges } from "@/lib/challenges/claims";
import { EVIDENCE_HINT_TEXT } from "@/lib/challenges/evidence";
import { challengeDatesText } from "@/lib/challenges/form";
import { challengePointsLine, claimRefusalText, EVIDENCE_LABELS, MAX_CLAIM_NOTE, MAX_EVIDENCE_URL } from "@/lib/challenges/rules";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { submitClaimAction, withdrawClaimAction } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Challenge" };

/** One challenge for a member: what it is, the claim form (note, link, file), and their claims. Only challenges they can see (RLS). */
export default async function ChallengePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUserPage(`/challenges/${id}`);
  const store = await getUserStore();
  const now = new Date();
  const timeZone = appTimezone();
  const [me, config, { isAdmin, sidebar }] = await Promise.all([user.email ? store.getPersonByEmail(user.email) : Promise.resolve(null), store.getPointsConfig(), pageNavigation(user)]);
  const found = me ? (await memberChallenges(store, me.id, now).catch(() => [])).find((m) => m.challenge.id === id) : undefined;
  if (!found) notFound();
  const { challenge: c, claims, refusal } = found;
  const points = challengePointsLine(c.points, config.pointsEnabled);
  const fileUrls = new Map<string, string>();
  await Promise.all(
    claims
      .filter((k) => k.evidencePath)
      .map(async (x) => {
        const url = await store.evidenceUrl(x.evidencePath!).catch(() => null);
        if (url) fileUrls.set(x.id, url);
      }),
  );

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} sidebar={sidebar} points={config} />
      <main className="page narrow-page">
        <nav className="breadcrumb" aria-label="Breadcrumb">
          <Link href="/challenges">Challenges</Link> <span aria-hidden="true">/</span> {c.title}
        </nav>
        <h1>{c.title}</h1>
        {c.description ? <p className="pre-wrap">{c.description}</p> : null}
        <ul className="facts">
          <li>{challengeDatesText(c, timeZone)}</li>
          {points ? <li>{points}</li> : null}
          <li>
            {EVIDENCE_LABELS[c.evidence]}
            {c.evidencePrompt ? `: ${c.evidencePrompt}` : ""}
          </li>
          {c.maxClaimsPerPerson > 1 ? <li>Up to {c.maxClaimsPerPerson} claims each</li> : null}
        </ul>

        {refusal ? (
          <p className="notice">{claimRefusalText(refusal, c.maxClaimsPerPerson)}.</p>
        ) : (
          <section className="card">
            <h2>Claim it</h2>
            <p className="muted small">An admin reviews each claim; you&apos;ll get a Slack DM with the result.</p>
            <ActionForm action={submitClaimAction} submitLabel="Send claim" requestKey={randomUUID()} resetOnSuccess className="settings-form">
              <input type="hidden" name="challengeId" value={c.id} />
              <label className="field">
                <span>A note for the admin</span>
                <textarea name="note" rows={3} maxLength={MAX_CLAIM_NOTE} placeholder="What did you do?" />
              </label>
              {c.evidence !== "none" ? (
                <>
                  <label className="field">
                    <span>Evidence link{c.evidence === "optional" ? " (optional)" : ""}</span>
                    <input name="evidenceUrl" type="url" maxLength={MAX_EVIDENCE_URL} pattern="https://.*" placeholder="https://…" />
                  </label>
                  <label className="field">
                    <span>Or attach a file{c.evidence === "optional" ? " (optional)" : ""}</span>
                    <input name="evidenceFile" type="file" accept=".png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf" />
                    <span className="muted small">
                      {EVIDENCE_HINT_TEXT} Only you and Kudos admins can see it.{c.evidence === "required" ? " A link or a file is needed." : ""}
                    </span>
                  </label>
                </>
              ) : null}
            </ActionForm>
          </section>
        )}

        {claims.length > 0 ? (
          <section className="card">
            <h2>Your claims</h2>
            <ClaimList claims={claims} fileUrls={fileUrls} timeZone={timeZone} pointsEnabled={config.pointsEnabled} withdraw={withdrawClaimAction} />
          </section>
        ) : null}
      </main>
    </>
  );
}
