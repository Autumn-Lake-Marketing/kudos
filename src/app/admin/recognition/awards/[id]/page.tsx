import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { AwardFields } from "@/components/admin/AwardFields";
import { canManageGiving } from "@/lib/auth/authorize";
import { requireAdminPage } from "@/lib/auth/guards";
import { AWARD_PERIOD_LABELS, awardLabel, awardPointsLine, awardWindow, budgetLine, grantsByPeriod, usedInWindow } from "@/lib/awards/rules";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { pickablePeople } from "@/lib/groups/form";
import { adminTitleFrom } from "@/lib/meta/page-titles";
import { saveAwardAction, setAwardStateAction } from "../actions";

export const dynamic = "force-dynamic";

/** The tab: its name (for an admin), else "Spot award". */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return adminTitleFrom("Spot award", async (store) => (await store.getAward(id))?.name);
}

/**
 * One spot award: this period's budget, the count per period, every time it was given, and (super
 * admins and owners only) the editor, "Reset budget" for a manual budget and Archive.
 */
export default async function AwardPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ saved?: string }> }) {
  const { id } = await params;
  const admin = await requireAdminPage(`/admin/recognition/awards/${id}`);
  const canEdit = canManageGiving(admin);
  const store = await getUserStore();
  const award = await store.getAward(id);
  if (!award) notFound();
  const now = new Date();
  const timeZone = appTimezone();
  const [people, config, grants] = await Promise.all([store.listPeople(), store.getPointsConfig(), store.listAwardGrants({ awardIds: [award.id] })]);
  const window = awardWindow(now, timeZone, award.period, award.budgetResetAt);
  const used = usedInWindow(grants, window);
  const periods = grantsByPeriod(grants, award, timeZone, now);
  const byPerson = new Map(people.map((p) => [p.id, p]));
  const name = (pid: string) => byPerson.get(pid)?.realName ?? byPerson.get(pid)?.displayName ?? "Someone";
  const saved = (await searchParams)?.saved === "1";
  const range = (start: Date | null, end: Date | null) =>
    start && end ? `${formatDate(start, timeZone)} – ${formatDate(new Date(end.getTime() - 1), timeZone)}` : start ? `Since ${formatDate(start, timeZone)}` : end ? `Before ${formatDate(end, timeZone)}` : "Since it was added";

  return (
    <main>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/admin/recognition/awards">Spot awards</Link> <span aria-hidden="true">/</span> {award.name}
      </nav>
      <h1>{awardLabel(award)}</h1>
      {saved ? <p className="notice success" role="status">Saved.</p> : null}
      {award.archivedAt ? <p className="notice">Archived on {formatDate(award.archivedAt, timeZone)}. It can&apos;t be given anymore; its history stays.</p> : null}
      {award.description ? <p>{award.description}</p> : null}

      <div className="columns">
        <section className="card column">
          <h2>Budget</h2>
          <p>
            <strong>{budgetLine(award, used, window)}</strong>
          </p>
          <p className="muted small">
            {AWARD_PERIOD_LABELS[award.period]}
            {config.pointsEnabled ? ` · ${awardPointsLine(award.points, true) ?? "Recognition only"} each` : ""}
          </p>
          <table className="small">
            <thead>
              <tr>
                <th scope="col">Period</th>
                <th scope="col">Given</th>
              </tr>
            </thead>
            <tbody>
              {periods.map((p) => (
                <tr key={`${p.start?.getTime() ?? "start"}-${p.end?.getTime() ?? "now"}`}>
                  <td>{range(p.start, p.end)}</td>
                  <td>
                    {p.given}
                    {award.budgetCount !== null ? ` of ${award.budgetCount}` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {canEdit && award.period === "manual" && !award.archivedAt ? (
            <ActionForm action={setAwardStateAction} submitLabel="Reset budget" variant="secondary" confirmText={`Reset ${award.name}'s budget? It counts from now.`}>
              <input type="hidden" name="id" value={award.id} />
              <input type="hidden" name="action" value="reset_budget" />
            </ActionForm>
          ) : null}
        </section>
        <section className="card column">
          <h2>Who can give it</h2>
          <p className="muted small">Admins and super admins can always give it.</p>
          {award.giverIds.length ? <p>{award.giverIds.map(name).join(", ")}</p> : <p className="muted">Nobody else.</p>}
        </section>
      </div>

      {canEdit && !award.archivedAt ? (
        <section className="card">
          <h2>Edit</h2>
          <ActionForm action={saveAwardAction} submitLabel="Save award" className="settings-form">
            <AwardFields award={award} people={pickablePeople(people)} pointsEnabled={config.pointsEnabled} />
          </ActionForm>
          <ActionForm action={setAwardStateAction} submitLabel="Archive award" variant="secondary" confirmText={`Archive ${award.name}? It can't be given anymore; its history stays.`}>
            <input type="hidden" name="id" value={award.id} />
            <input type="hidden" name="action" value="archive" />
          </ActionForm>
        </section>
      ) : null}

      <section className="card">
        <h2>Given ({grants.length})</h2>
        {grants.length === 0 ? (
          <p className="muted empty">Not given yet.</p>
        ) : (
          <ul className="award-history">
            {grants.map((g) => (
              <li key={g.id}>
                <strong>{name(g.recipientId)}</strong> from {name(g.giverId)}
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
    </main>
  );
}
