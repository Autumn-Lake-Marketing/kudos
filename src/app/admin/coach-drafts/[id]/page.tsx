import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { CoachDraftView, type DraftLookups } from "@/components/admin/CoachDraftView";
import { PeopleChecklist } from "@/components/admin/PeopleChecklist";
import { canManageGiving } from "@/lib/auth/authorize";
import { requireAdminPage } from "@/lib/auth/guards";
import { carryOutLinks, isUuid, KIND_LABELS } from "@/lib/coach/drafts";
import { MAX_DECLINE_REASON, MAX_DRAFT_BODY, MAX_DRAFT_TITLE, MAX_SUGGESTED_POINTS } from "@/lib/coach/limits";
import { curatedGifOptions } from "@/lib/coach/read-tools";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { publicGifEnv } from "@/lib/gifs/hosts";
import { pickablePeople } from "@/lib/groups/form";
import { approveCoachDraftAction, declineCoachDraftAction, editCoachDraftAction } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Coach draft" };

/**
 * One Coach draft (admins and super admins): Edit, Approve or Decline while it waits. Approving an
 * announcement posts it once in the kudos channel; approving a proposal only marks it approved and
 * links to the page that carries it out (nothing is given automatically).
 */
export default async function CoachDraftPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const admin = await requireAdminPage(`/admin/coach-drafts/${encodeURIComponent(id)}`);
  if (!isUuid(id)) notFound();
  const store = await getUserStore();
  const draft = await store.getCoachDraft(id.toLowerCase());
  if (!draft) notFound();
  const [people, groups, awards, tokens, settings, gifs] = await Promise.all([
    store.listPeople(),
    store.listGroups(),
    store.listAwards({ includeArchived: true }),
    store.listBotTokens(),
    store.getSettings(),
    draft.status === "pending" ? curatedGifOptions({ store, env: publicGifEnv() }).catch(() => []) : Promise.resolve([]),
  ]);
  const lookups: DraftLookups = {
    people: new Map(people.map((p) => [p.id, p])),
    groups: new Map(groups.map((g) => [g.id, g])),
    awards: new Map(awards.map((a) => [a.id, a])),
    bots: new Map(tokens.map((t) => [t.id, t.name])),
    timeZone: appTimezone(),
  };
  const isAnnouncement = draft.kind === "announcement";
  const links = carryOutLinks(draft.kind, { canManagePoints: canManageGiving(admin), awardId: draft.awardId });
  const ticked = new Set(draft.audienceGroupIds);
  const currentGifIsCurated = draft.gifCuratedId !== null && gifs.some((g) => g.id === draft.gifCuratedId);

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
            <h2 id="approve-title">Approve</h2>
            {isAnnouncement ? (
              <>
                <p className="muted">
                  Posts it once in the kudos channel{draft.gifUrl ? ", with its GIF" : ""}. Edit it first if anything should change.
                </p>
                {settings.kudosChannelId ? null : <p className="notice warn">Pick the kudos channel in Settings first: there&apos;s nowhere to post it yet.</p>}
                <ActionForm action={approveCoachDraftAction} submitLabel="Approve and post" confirmText="Post this announcement in the kudos channel now?">
                  <input type="hidden" name="id" value={draft.id} />
                </ActionForm>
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
              <label className="field">
                <span>GIF</span>
                <select name="gif" defaultValue={currentGifIsCurated ? `curated:${draft.gifCuratedId}` : draft.gifUrl ? "keep" : "none"}>
                  <option value="none">No GIF</option>
                  {draft.gifUrl && !currentGifIsCurated ? <option value="keep">Keep the bot&apos;s GIF</option> : null}
                  {gifs.map((g) => (
                    <option key={g.id} value={`curated:${g.id}`}>
                      {g.from}: {g.alt}
                    </option>
                  ))}
                </select>
              </label>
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
