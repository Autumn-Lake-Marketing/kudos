import type { Metadata } from "next";
import Link from "next/link";
import { canManageGiving } from "@/lib/auth/authorize";
import { requireAdminPage } from "@/lib/auth/guards";
import { awardLabel, awardPointsLine, awardWindow, budgetLine, usedInWindow } from "@/lib/awards/rules";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Spot awards" };

/**
 * Admin > Recognition > Spot awards: every award with what's left of its budget this period, and
 * the latest awards given. Super admins and owners add and change awards (they create points);
 * other admins see the list and history and can give them.
 */
export default async function AwardsPage() {
  const admin = await requireAdminPage("/admin/recognition/awards");
  const canEdit = canManageGiving(admin);
  const store = await getUserStore();
  const now = new Date();
  const timeZone = appTimezone();
  const [awards, config, people, recent] = await Promise.all([
    store.listAwards({ includeArchived: true }),
    store.getPointsConfig(),
    store.listPeople(),
    store.listAwardGrants({ limit: 25 }),
  ]);
  const active = awards.filter((a) => a.archivedAt === null);
  const archived = awards.filter((a) => a.archivedAt !== null);
  // Only what counts now: grants since the earliest current window.
  const windows = new Map(active.map((a) => [a.id, awardWindow(now, timeZone, a.period, a.budgetResetAt)]));
  const earliest = [...windows.values()].reduce<Date | null>((m, w) => (w.start === null ? null : m === null ? null : w.start < m ? w.start : m), now);
  const counted = active.length ? await store.listAwardGrants({ awardIds: active.map((a) => a.id), ...(earliest ? { from: earliest } : {}) }) : [];
  const byPerson = new Map(people.map((p) => [p.id, p]));
  const name = (id: string) => byPerson.get(id)?.realName ?? byPerson.get(id)?.displayName ?? "Someone";
  const awardName = new Map(awards.map((a) => [a.id, awardLabel(a)]));

  return (
    <main>
      <div className="toolbar">
        <h1>Spot awards</h1>
        <div className="toolbar-end">
          <Link className="button secondary" href="/awards/give">
            Give an award
          </Link>
          {canEdit ? (
            <Link className="button" href="/admin/recognition/awards/new">
              New award
            </Link>
          ) : null}
        </div>
      </div>
      <p className="muted">
        Named awards like Employee of the Month, {config.pointsEnabled ? "each with a set number of points and" : "each with"} an optional limit per period. Admins
        and the givers each award names can give them on the Kudos site or from Kudos&apos;s home tab in Slack; every award is posted in the kudos channel
        and the recipient gets a DM.
      </p>
      {active.length === 0 ? (
        <p className="card muted empty">{canEdit ? "No awards yet. Add one." : "No awards yet. A super admin adds them."}</p>
      ) : (
        <div className="card table-card table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Award</th>
                {config.pointsEnabled ? <th scope="col">Points</th> : null}
                <th scope="col">This period</th>
                <th scope="col">Givers</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {active.map((a) => {
                const w = windows.get(a.id)!;
                const used = usedInWindow(counted.filter((g) => g.awardId === a.id), w);
                return (
                  <tr key={a.id}>
                    <td>
                      <Link href={`/admin/recognition/awards/${a.id}`}>
                        <strong>{awardLabel(a)}</strong>
                      </Link>
                    </td>
                    {config.pointsEnabled ? <td>{awardPointsLine(a.points, true) ?? "Recognition only"}</td> : null}
                    <td>{budgetLine(a, used, w)}</td>
                    <td>{a.giverIds.length ? `Admins + ${a.giverIds.length}` : "Admins"}</td>
                    <td>{a.active ? <span className="pill ok">Active</span> : <span className="pill">Paused</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <section className="card">
        <h2>Recently given</h2>
        {recent.length === 0 ? (
          <p className="muted empty">No awards given yet.</p>
        ) : (
          <ul className="award-history">
            {recent.map((g) => (
              <li key={g.id}>
                <strong>{awardName.get(g.awardId) ?? "An award"}</strong> to <strong>{name(g.recipientId)}</strong> from {name(g.giverId)}
                <span className="muted small">
                  {" "}
                  · {formatDate(g.createdAt, timeZone)}
                  {config.pointsEnabled && g.points > 0 ? ` · ${g.points.toLocaleString("en-US")} points` : ""}
                </span>
                <p className="small">{g.message}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {archived.length > 0 ? (
        <details className="card">
          <summary>Archived awards ({archived.length})</summary>
          <ul>
            {archived.map((a) => (
              <li key={a.id}>
                <Link href={`/admin/recognition/awards/${a.id}`}>{awardLabel(a)}</Link>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </main>
  );
}
