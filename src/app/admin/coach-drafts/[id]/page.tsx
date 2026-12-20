import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { CoachDraftView, type DraftLookups } from "@/components/admin/CoachDraftView";
import { PeopleChecklist } from "@/components/admin/PeopleChecklist";
import { canManageGiving } from "@/lib/auth/authorize";
import { requireAdminPage } from "@/lib/auth/guards";
import { carryOutLinks, isUuid, KIND_LABELS } from "@/lib/coach/drafts";
import { MAX_DECLINE_REASON, MAX_DRAFT_BODY, MAX_DRAFT_TITLE, MAX_SUGGESTED_POINTS, POST_CLAIM_MINUTES, SCHEDULE_CRON_MINUTES } from "@/lib/coach/limits";
import { localFields, scheduleDateBounds, schedulePrefill, scheduledText } from "@/lib/coach/schedule";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { pickablePeople } from "@/lib/groups/form";
import { MAX_GIF_URL } from "@/lib/coach/gif";
import { formatDateTime } from "@/lib/format";
import { approveCoachDraftAction, declineCoachDraftAction, editCoachDraftAction, resolveCoachPostAction, scheduleCoachDraftAction, unscheduleCoachDraftAction } from "../actions";

export const dynamic = "force-dynamic";
/** Its actions (posting an approved announcement) finish well inside the 5-minute posting lease. */
export const maxDuration = 60;

export const metadata: Metadata = { title: "Coach draft" };

/** The scheduler's date and time fields, labelled with the app time zone. */
function WhenFields({ date, time, min, max, timeZone }: { date: string; time: string; min: string; max: string; timeZone: string }) {
  return (
    <div className="special-date-when">
      <label className="field">
        <span>Date</span>
        <input name="date" type="date" required min={min} max={max} defaultValue={date} />
      </label>
      <label className="field">
        <span>Time in {timeZone}</span>
        <input name="time" type="time" required defaultValue={time} />
      </label>
    </div>
  );
}

/**
 * One Coach draft (admins and super admins): Edit, Approve or Decline while it waits. An
 * announcement is approved by "Post now" (posted once in the kudos channel right away) or "Schedule
 * for later" (a date and time in KUDOS_TIMEZONE; the coach-scheduled cron posts it once then). A
 * scheduled one can be rescheduled, posted now instead, or have its schedule cancelled (it waits
 * again). Approving a proposal only marks it approved and links to the page that carries it out
 * (nothing is given automatically).
 */
export default async function CoachDraftPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const admin = await requireAdminPage(`/admin/coach-drafts/${encodeURIComponent(id)}`);
  if (!isUuid(id)) notFound();
  const store = await getUserStore();
  const draft = await store.getCoachDraft(id.toLowerCase());
  if (!draft) notFound();
  const [people, groups, awards, tokens, settings] = await Promise.all([
    store.listPeople(),
    store.listGroups(),
    store.listAwards({ includeArchived: true }),
    store.listBotTokens(),
    store.getSettings(),
  ]);
  const lookups: DraftLookups = {
    people: new Map(people.map((p) => [p.id, p])),
    groups: new Map(groups.map((g) => [g.id, g])),
    awards: new Map(awards.map((a) => [a.id, a])),
    bots: new Map(tokens.map((t) => [t.id, t.name])),
    timeZone: appTimezone(),
    now: new Date(),
  };
  const isAnnouncement = draft.kind === "announcement";
  // Held: Slack didn't confirm a post, or a posting claim was left past its lease (the server
  // stopped mid-post). Either way it may be in the channel: an admin says whether it is.
  const leaseEnd = new Date(new Date().getTime() - POST_CLAIM_MINUTES * 60_000);
  const held = isAnnouncement && (draft.postUncertain || (draft.postingClaimedAt !== null && draft.postingClaimedAt <= leaseEnd));
  const links = carryOutLinks(draft.kind, { canManagePoints: canManageGiving(admin), awardId: draft.awardId });
  const ticked = new Set(draft.audienceGroupIds);
  const timeZone = appTimezone();
  const now = new Date();
  const bounds = scheduleDateBounds({ now, timeZone });
  const scheduledFor = isAnnouncement && draft.status === "pending" && !held ? draft.scheduledFor : null;
  const prefill = scheduledFor ? localFields(scheduledFor, timeZone) : schedulePrefill(draft, { now, timeZone });
  const fromBot = !scheduledFor && prefill.date !== "" && (draft.proposedSendAt !== null || draft.proposedDate !== null);
  const noChannel = settings.kudosChannelId ? null : <p className="notice warn">Pick the kudos channel in Settings first: there&apos;s nowhere to post it yet.</p>;

  return (
    <main>
      <p className="muted small">
        <Link href="/admin/coach-drafts">← Coach drafts</Link>
      </p>
      <h1>{KIND_LABELS[draft.kind]} draft</h1>
      <section className="card">
        <CoachDraftView draft={draft} lookups={lookups} />
      </section>

      {draft.status === "pending" ? (
        <>
          <section className="card" aria-labelledby="approve-title">
            <h2 id="approve-title">{scheduledFor ? "Scheduled" : "Approve"}</h2>
            {held ? (
              <>
                <p className="notice warn">
                  Slack didn&apos;t confirm the last post of this draft, so it may already be in the kudos channel. Nothing is posted again until
                  you check the channel and say whether it&apos;s there.
                </p>
                <ActionForm action={resolveCoachPostAction} submitLabel="It's in the channel: mark approved" variant="secondary">
                  <input type="hidden" name="id" value={draft.id} />
                  <input type="hidden" name="resolution" value="posted" />
                </ActionForm>
                <ActionForm action={resolveCoachPostAction} submitLabel="It isn't there: post it now" confirmText="You checked the kudos channel and it isn't there? Post it now?">
                  <input type="hidden" name="id" value={draft.id} />
                  <input type="hidden" name="resolution" value="not_posted" />
                </ActionForm>
              </>
            ) : isAnnouncement && scheduledFor ? (
              <>
                <p className="notice ok">
                  Scheduled for <strong>{scheduledText(scheduledFor, timeZone)}</strong>
                  {draft.scheduledBy ? ` by ${draft.scheduledBy}` : ""}
                  {draft.scheduledAt ? ` on ${formatDateTime(draft.scheduledAt, timeZone)}` : ""}. It&apos;s posted once in the kudos channel
                  {draft.gifUrl ? ", with its GIF," : ""} automatically, within about {SCHEDULE_CRON_MINUTES} minutes of that time.
                </p>
                {noChannel}
                <div className="coach-schedule">
                  <div>
                    <h3>Reschedule</h3>
                    <ActionForm action={scheduleCoachDraftAction} submitLabel="Reschedule">
                      <input type="hidden" name="id" value={draft.id} />
                      <input type="hidden" name="mode" value="reschedule" />
                      <WhenFields date={prefill.date} time={prefill.time} min={bounds.min} max={bounds.max} timeZone={timeZone} />
                    </ActionForm>
                  </div>
                  <div>
                    <h3>Post now</h3>
                    <p className="muted small">Posts it right away instead of at its time.</p>
                    <ActionForm action={approveCoachDraftAction} submitLabel="Post now" confirmText="Post this announcement in the kudos channel now, instead of at its scheduled time?">
                      <input type="hidden" name="id" value={draft.id} />
                    </ActionForm>
                  </div>
                  <div>
                    <h3>Cancel schedule</h3>
                    <p className="muted small">Nothing is posted; it waits again as a draft you can edit, post, schedule or decline.</p>
                    <ActionForm action={unscheduleCoachDraftAction} submitLabel="Cancel schedule" variant="secondary">
                      <input type="hidden" name="id" value={draft.id} />
                    </ActionForm>
                  </div>
                </div>
              </>
            ) : isAnnouncement ? (
              <>
                <p className="muted">
                  Post it now or schedule it for later: either way it&apos;s posted once in the kudos channel{draft.gifUrl ? ", with its GIF" : ""}. Edit it
                  first if anything should change.
                </p>
                {noChannel}
                <div className="coach-schedule">
                  <div>
                    <h3>Post now</h3>
                    <ActionForm action={approveCoachDraftAction} submitLabel="Post now" confirmText="Post this announcement in the kudos channel now?">
                      <input type="hidden" name="id" value={draft.id} />
                    </ActionForm>
                  </div>
                  <div>
                    <h3>Schedule for later</h3>
                    <ActionForm action={scheduleCoachDraftAction} submitLabel="Schedule for later">
                      <input type="hidden" name="id" value={draft.id} />
                      <WhenFields date={prefill.date} time={prefill.time} min={bounds.min} max={bounds.max} timeZone={timeZone} />
                    </ActionForm>
                    <p className="muted small">
                      {fromBot ? "Prefilled with the time the bot proposed. " : ""}It&apos;s posted once, automatically, within about {SCHEDULE_CRON_MINUTES} minutes of
                      that time. Up to a year ahead.
                    </p>
                  </div>
                </div>
              </>
            ) : (
              <>
                <p className="muted">
                  Approving only marks it approved: no points, award or post happen automatically. Then carry it out yourself
                  {links.length ? ":" : "."}
                </p>
                {links.length ? (
                  <ul>
                    {links.map((l) => (
                      <li key={l.href}>
                        <Link href={l.href}>{l.label}</Link>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <ActionForm action={approveCoachDraftAction} submitLabel="Approve">
                  <input type="hidden" name="id" value={draft.id} />
                </ActionForm>
              </>
            )}
          </section>

          {held ? null : (
          <section className="card" aria-labelledby="edit-title">
            <h2 id="edit-title">Edit</h2>
            <ActionForm action={editCoachDraftAction} submitLabel="Save changes">
              <input type="hidden" name="id" value={draft.id} />
              <label className="field">
                <span>Title{isAnnouncement ? " (optional)" : ""}</span>
                <input name="title" maxLength={MAX_DRAFT_TITLE} required={!isAnnouncement} defaultValue={draft.title ?? ""} />
              </label>
              <label className="field">
                <span>Text</span>
                <textarea name="body" rows={6} required maxLength={MAX_DRAFT_BODY} defaultValue={draft.body} />
              </label>
              {isAnnouncement ? (
                <>
                  <label className="field">
                    <span>GIF link (optional)</span>
                    <input name="gifUrl" type="url" maxLength={MAX_GIF_URL} defaultValue={draft.gifUrl ?? ""} placeholder="https://media.giphy.com/media/…/giphy.gif" />
                  </label>
                  <p className="muted small">A GIF or WebP link on media.giphy.com, i.giphy.com, media.tenor.com or static.klipy.com. Paste another to replace it.</p>
                  {draft.gifUrl ? (
                    <label className="check">
                      <input type="checkbox" name="removeGif" /> Remove the GIF
                    </label>
                  ) : null}
                </>
              ) : null}
              {!isAnnouncement ? (
                <label className="field">
                  <span>Suggested points (optional)</span>
                  <input name="suggestedPoints" type="number" min={1} max={MAX_SUGGESTED_POINTS} step={1} defaultValue={draft.suggestedPoints ?? ""} />
                </label>
              ) : null}
              <details>
                <summary className="small">Who it&apos;s for</summary>
                {groups.length > 0 ? (
                  <fieldset className="field people-checklist">
                    <legend>Groups</legend>
                    <ul>
                      {groups.map((g) => (
                        <li key={g.id}>
                          <label>
                            <input type="checkbox" name="groupIds" value={g.id} defaultChecked={ticked.has(g.id)} /> {g.name}
                          </label>
                        </li>
                      ))}
                    </ul>
                  </fieldset>
                ) : null}
                <PeopleChecklist people={pickablePeople(people)} name="personIds" checked={draft.audiencePersonIds} legend="People" />
              </details>
            </ActionForm>
          </section>
          )}

          <section className="card" aria-labelledby="decline-title">
            <h2 id="decline-title">Decline</h2>
            <ActionForm action={declineCoachDraftAction} submitLabel="Decline" variant="secondary">
              <input type="hidden" name="id" value={draft.id} />
              <label className="field">
                <span>Reason (optional)</span>
                <textarea name="reason" rows={2} maxLength={MAX_DECLINE_REASON} />
              </label>
            </ActionForm>
          </section>
        </>
      ) : draft.status === "approved" && !isAnnouncement && links.length > 0 ? (
        <section className="card" aria-labelledby="carry-out-title">
          <h2 id="carry-out-title">Carry it out</h2>
          <p className="muted">Approving didn&apos;t give anything. Do it here:</p>
          <ul>
            {links.map((l) => (
              <li key={l.href}>
                <Link href={l.href}>{l.label}</Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
