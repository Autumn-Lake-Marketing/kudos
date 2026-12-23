import type { Metadata } from "next";
import Link from "next/link";
import { CoachDraftView, type DraftLookups } from "@/components/admin/CoachDraftView";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Coach drafts" };

const DECIDED = 50;

/**
 * Admin > Recognition > Coach drafts (admins and super admins): what the Kudos Coach bot drafted.
 * Waiting drafts first (newest first), then the announcements scheduled for later (soonest first,
 * with their time and who scheduled them; approved, so not counted in the badge), then the latest
 * decided ones. Nothing a draft says happens until an admin approves it on its page.
 */
export default async function CoachDraftsPage() {
  await requireAdminPage("/admin/coach-drafts");
  const store = await getUserStore();
  const [allPending, decided, people, groups, awards, tokens] = await Promise.all([
    store.listCoachDrafts({ statuses: ["pending"] }),
    store.listCoachDrafts({ statuses: ["approved", "declined"], limit: DECIDED }),
    store.listPeople(),
    store.listGroups(),
    store.listAwards({ includeArchived: true }),
    store.listBotTokens(),
  ]);
  const lookups: DraftLookups = {
    people: new Map(people.map((p) => [p.id, p])),
    groups: new Map(groups.map((g) => [g.id, g])),
    awards: new Map(awards.map((a) => [a.id, a])),
    bots: new Map(tokens.map((t) => [t.id, t.name])),
    timeZone: appTimezone(),
    now: new Date(),
  };
  const pending = allPending.filter((d) => d.scheduledFor === null);
  const scheduled = allPending.filter((d) => d.scheduledFor !== null).sort((a, b) => a.scheduledFor!.getTime() - b.scheduledFor!.getTime() || a.id.localeCompare(b.id));
  return (
    <main>
      <h1>Coach drafts</h1>
      <p className="muted">
        Drafts from the Kudos Coach bot. Nothing is posted and no points or awards are given until an admin approves here. An announcement
        is approved by posting it now, or by scheduling it for a later time: either way it&apos;s posted once in the kudos channel. Approving a
        giveaway, incentive or spot award only marks it approved: you carry it out yourself on Spot awards, Challenges or Points.
      </p>
      <p className="muted small">
        Bot tokens and the call log are in <Link href="/admin/settings/coach">Settings → Kudos Coach</Link>.
      </p>

      <section aria-labelledby="waiting-title">
        <h2 id="waiting-title">Waiting ({pending.length})</h2>
        {pending.length === 0 ? (
          <p className="card muted empty">No drafts waiting.</p>
        ) : (
          <ul className="coach-draft-list">
            {pending.map((d) => (
              <li key={d.id} className="card">
                <CoachDraftView draft={d} lookups={lookups} headingLevel={3} />
                <p>
                  <Link className="button" href={`/admin/coach-drafts/${d.id}`}>
                    Review
                  </Link>
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="scheduled-title">
        <h2 id="scheduled-title">Scheduled ({scheduled.length})</h2>
        {scheduled.length === 0 ? (
          <p className="card muted empty">No announcements scheduled.</p>
        ) : (
          <ul className="coach-draft-list">
            {scheduled.map((d) => (
              <li key={d.id} className="card">
                <CoachDraftView draft={d} lookups={lookups} headingLevel={3} />
                <p>
                  <Link className="button secondary" href={`/admin/coach-drafts/${d.id}`}>
                    Open
                  </Link>
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="decided-title">
        <h2 id="decided-title">Decided</h2>
        {decided.length === 0 ? (
          <p className="card muted empty">Nothing decided yet.</p>
        ) : (
          <ul className="coach-draft-list">
            {decided.map((d) => (
              <li key={d.id} className="card">
                <CoachDraftView draft={d} lookups={lookups} headingLevel={3} />
                <p>
                  <Link href={`/admin/coach-drafts/${d.id}`}>Open</Link>
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
