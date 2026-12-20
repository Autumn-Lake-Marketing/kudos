import type { Award, CoachDraft, KudosGroup, Person } from "@/lib/domain/types";
import { KIND_LABELS, STATUS_LABELS } from "@/lib/coach/drafts";
import { gifAltText, gifUrlProblem } from "@/lib/coach/gif";
import { POST_CLAIM_MINUTES } from "@/lib/coach/limits";
import { scheduledText } from "@/lib/coach/schedule";
import { formatDateTime } from "@/lib/format";
import { formatCalendarDate, parseIsoDate } from "@/lib/time/zoned";

export interface DraftLookups {
  people: Map<string, Person>;
  groups: Map<string, KudosGroup>;
  awards: Map<string, Award>;
  /** Bot names by token id. */
  bots: Map<string, string>;
  timeZone: string;
  /** When the page was made (a posting claim older than the lease is a held post). */
  now: Date;
}

/** Who a draft is for: names of the people and groups (unknown ones as "someone who left" / "a deleted group"). */
export function audienceText(draft: Pick<CoachDraft, "audiencePersonIds" | "audienceGroupIds">, l: Pick<DraftLookups, "people" | "groups">): string | null {
  const people = draft.audiencePersonIds.map((id) => {
    const p = l.people.get(id);
    return p ? (p.realName ?? p.displayName) : "someone who left";
  });
  const groups = draft.audienceGroupIds.map((id) => {
    const g = l.groups.get(id);
    return g ? `${g.name} (group)` : "a deleted group";
  });
  const all = [...people, ...groups];
  return all.length ? all.join(", ") : null;
}

/**
 * One Coach draft as an admin reads it: which bot, the kind, the text, its GIF (a preview, only for
 * a link on the allowed hosts), who it's for, suggested points, the award, the proposed day (or
 * time), when it's scheduled and by whom, the bot's reason, and what happened to it. All of it is
 * the bot's text, shown as plain text (React escapes it).
 */
export function CoachDraftView({ draft, lookups, headingLevel = 2 }: { draft: CoachDraft; lookups: DraftLookups; headingLevel?: 2 | 3 }) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const who = audienceText(draft, lookups);
  const award = draft.awardId ? lookups.awards.get(draft.awardId) : null;
  const day = draft.proposedDate ? parseIsoDate(draft.proposedDate) : null;
  const scheduled = draft.status === "pending" && draft.scheduledFor !== null;
  // Held: Slack didn't confirm a post, or a posting claim was left past its lease (the server or the
  // cron stopped mid-post). Either way it may be in the channel (the draft's page asks an admin).
  const held =
    draft.status === "pending" &&
    (draft.postUncertain || (draft.postingClaimedAt !== null && draft.postingClaimedAt.getTime() <= lookups.now.getTime() - POST_CLAIM_MINUTES * 60_000));
  return (
    <article className="coach-draft">
      <p className="coach-draft-meta">
        <span className="pill">{KIND_LABELS[draft.kind]}</span>{" "}
        {scheduled ? (
          <span className="pill ok">Scheduled</span>
        ) : (
          <span className={draft.status === "pending" ? "pill warn" : draft.status === "approved" ? "pill ok" : "pill"}>{STATUS_LABELS[draft.status]}</span>
        )}
        {draft.edited ? <span className="pill">Edited</span> : null}
        <span className="muted small">
          {" "}
          · from {lookups.bots.get(draft.tokenId) ?? "a bot"} · {formatDateTime(draft.createdAt, lookups.timeZone)}
        </span>
      </p>
      <Heading>{draft.title ?? (draft.kind === "announcement" ? "Announcement (no title)" : KIND_LABELS[draft.kind])}</Heading>
      <p className="coach-draft-body">{draft.body}</p>
      {draft.gifUrl && gifUrlProblem(draft.gifUrl) === null ? (
        <figure className="kudos-gif">
          {/* eslint-disable-next-line @next/next/no-img-element -- a GIF service's media host; next/image would re-host it. */}
          <img src={draft.gifUrl} alt={gifAltText(draft)} loading="lazy" referrerPolicy="no-referrer" />
        </figure>
      ) : null}
      <dl className="coach-draft-facts">
        {who ? (
          <>
            <dt>For</dt>
            <dd>{who}</dd>
          </>
        ) : null}
        {draft.suggestedPoints !== null ? (
          <>
            <dt>Suggested points</dt>
            <dd>{draft.suggestedPoints.toLocaleString("en-US")} points</dd>
          </>
        ) : null}
        {draft.kind === "spot_award" ? (
          <>
            <dt>Spot award</dt>
            <dd>{award ? award.name : draft.awardId ? "An award that's no longer there" : "None named"}</dd>
          </>
        ) : null}
        {scheduled && draft.scheduledFor ? (
          <>
            <dt>Scheduled for</dt>
            <dd>
              <strong>{scheduledText(draft.scheduledFor, lookups.timeZone)}</strong>
              {draft.scheduledBy ? ` · by ${draft.scheduledBy}` : ""}
            </dd>
          </>
        ) : null}
        {draft.proposedSendAt ? (
          <>
            <dt>Proposed for</dt>
            <dd>{scheduledText(draft.proposedSendAt, lookups.timeZone)}</dd>
          </>
        ) : day ? (
          <>
            <dt>Proposed for</dt>
            <dd>{formatCalendarDate(day, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}</dd>
          </>
        ) : null}
        {draft.rationale ? (
          <>
            <dt>Why the bot suggests it</dt>
            <dd className="coach-draft-body">{draft.rationale}</dd>
          </>
        ) : null}
        {draft.status !== "pending" && draft.decidedAt ? (
          <>
            <dt>{STATUS_LABELS[draft.status]}</dt>
            <dd>
              {formatDateTime(draft.decidedAt, lookups.timeZone)}
              {draft.decidedBy ? ` by ${draft.decidedBy}` : ""}
              {draft.resultTs ? " · posted in the kudos channel" : draft.kind === "announcement" && draft.status === "approved" && draft.postUncertain ? " · an admin found it in the kudos channel" : ""}
            </dd>
          </>
        ) : null}
        {draft.declineReason ? (
          <>
            <dt>Reason</dt>
            <dd>{draft.declineReason}</dd>
          </>
        ) : null}
      </dl>
      {draft.status === "pending" && draft.lastError ? <p className="notice warn">Last try: {draft.lastError}</p> : null}
      {held ? <p className="notice warn">Held: check the kudos channel before it can be posted.</p> : null}
    </article>
  );
}
