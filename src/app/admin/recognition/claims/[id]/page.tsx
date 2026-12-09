import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { normalizeEmail } from "@/lib/auth/allowlist";
import { requireAdminPage } from "@/lib/auth/guards";
import { challengePointsLine, CLAIM_STATUS_LABELS, EVIDENCE_LABELS, MAX_REVIEW_NOTE } from "@/lib/challenges/rules";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { formatDateTime } from "@/lib/format";
import { reviewClaimAction } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Challenge claim" };

/** One claim for admins: what was claimed, the evidence (a short-lived link to a file), and Approve / Reject while it waits. */
export default async function ClaimPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const admin = await requireAdminPage(`/admin/recognition/claims/${id}`);
  const store = await getUserStore();
  const claim = await store.getChallengeClaim(id);
  if (!claim) notFound();
  const timeZone = appTimezone();
  const [challenge, claimant, reviewer, config] = await Promise.all([
    store.getChallenge(claim.challengeId),
    store.getPerson(claim.personId),
    claim.reviewedByPersonId ? store.getPerson(claim.reviewedByPersonId) : Promise.resolve(null),
    store.getPointsConfig(),
  ]);
  const fileUrl = claim.evidencePath ? await store.evidenceUrl(claim.evidencePath).catch(() => null) : null;
  const own = Boolean(claimant?.email && normalizeEmail(claimant.email) === normalizeEmail(admin.email));
  const name = claimant?.realName ?? claimant?.displayName ?? "Someone";
  const points = challenge ? challengePointsLine(challenge.points, config.pointsEnabled) : null;

  return (
    <main className="narrow-page">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/admin/recognition/claims">Challenge claims</Link> <span aria-hidden="true">/</span> {name}
      </nav>
      <div className="toolbar">
        <h1>
          {name}: {challenge?.title ?? "a challenge"}
        </h1>
        <span className={claim.status === "approved" ? "pill ok" : claim.status === "submitted" ? "pill warn" : "pill"}>{CLAIM_STATUS_LABELS[claim.status]}</span>
      </div>
      <section className="card">
        <p className="muted small">
          Sent {formatDateTime(claim.createdAt, timeZone)}
          {challenge ? (
            <>
              {" · "}
              <Link href={`/admin/recognition/challenges/${challenge.id}`}>{challenge.title}</Link> · {EVIDENCE_LABELS[challenge.evidence]}
              {points ? ` · ${points}` : ""}
            </>
          ) : null}
        </p>
        {challenge?.evidencePrompt ? <p className="muted small">Asked for: {challenge.evidencePrompt}</p> : null}
        <h2>Note</h2>
        <p className="pre-wrap">{claim.note || <span className="muted">No note.</span>}</p>
        <h2>Evidence</h2>
        {!claim.evidenceUrl && !claim.evidencePath ? <p className="muted">None.</p> : null}
        {claim.evidenceUrl ? (
          <p className="break-anywhere">
            Link:{" "}
            <a href={claim.evidenceUrl} rel="noopener noreferrer nofollow" target="_blank">
              {claim.evidenceUrl}
            </a>
          </p>
        ) : null}
        {claim.evidencePath ? (
          <p>
            File:{" "}
            {fileUrl ? (
              <a href={fileUrl} rel="noopener noreferrer" target="_blank">
                {claim.evidenceName ?? "evidence"}
              </a>
            ) : (
              <span className="muted">{claim.evidenceName ?? "evidence"} (couldn&apos;t make a link right now; reload the page)</span>
            )}
            <span className="muted small"> · the link works for a few minutes</span>
          </p>
        ) : null}
      </section>

      {claim.status === "submitted" ? (
        own ? (
          <p className="notice">This is your own claim, so another admin reviews it.</p>
        ) : (
          <div className="columns">
            <section className="card column">
              <h2>Approve</h2>
              <ActionForm action={reviewClaimAction} submitLabel="Approve">
                <input type="hidden" name="claimId" value={claim.id} />
                <input type="hidden" name="decision" value="approve" />
                <label className="field">
                  <span>Note to them (optional)</span>
                  <input name="note" maxLength={MAX_REVIEW_NOTE} />
                </label>
              </ActionForm>
            </section>
            <section className="card column">
              <h2>Reject</h2>
              <ActionForm action={reviewClaimAction} submitLabel="Reject" variant="secondary">
                <input type="hidden" name="claimId" value={claim.id} />
                <input type="hidden" name="decision" value="reject" />
                <label className="field">
                  <span>Why it wasn&apos;t approved (they&apos;ll see this)</span>
                  <textarea name="note" rows={2} maxLength={MAX_REVIEW_NOTE} required />
                </label>
              </ActionForm>
            </section>
          </div>
        )
      ) : (
        <section className="card">
          <h2>Review</h2>
          {claim.status === "withdrawn" ? (
            <p>Withdrawn by {name}.</p>
          ) : (
            <p>
              {claim.status === "approved" ? "Approved" : "Not approved"} by {reviewer?.realName ?? reviewer?.displayName ?? claim.reviewedBy ?? "an admin"}
              {claim.reviewedAt ? ` on ${formatDateTime(claim.reviewedAt, timeZone)}` : ""}.
              {config.pointsEnabled && claim.points > 0 ? ` ${claim.points.toLocaleString("en-US")} points added.` : ""}
            </p>
          )}
          {claim.reviewNote ? <p className="pre-wrap">{claim.reviewNote}</p> : null}
        </section>
      )}
    </main>
  );
}
