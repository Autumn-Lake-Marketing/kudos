import type { Metadata } from "next";
import Link from "next/link";
import { requireAdminPage } from "@/lib/auth/guards";
import { challengeDatesText } from "@/lib/challenges/form";
import { CHALLENGE_STATUS_LABELS, challengePointsLine, EVIDENCE_LABELS } from "@/lib/challenges/rules";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { groupNames } from "@/lib/groups/form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Challenges" };

/** Admin > Recognition > Challenges: every challenge (archived ones folded away), with its claims. Every admin. */
export default async function ChallengesPage() {
  await requireAdminPage("/admin/recognition/challenges");
  const store = await getUserStore();
  const timeZone = appTimezone();
  const [challenges, groups, config, claims] = await Promise.all([store.listChallenges(), store.listGroups(), store.getPointsConfig(), store.listChallengeClaims({ statuses: ["submitted", "approved"] })]);
  const shown = challenges.filter((c) => c.status !== "archived");
  const archived = challenges.filter((c) => c.status === "archived");
  const count = (id: string, status: "submitted" | "approved") => claims.filter((x) => x.challengeId === id && x.status === status).length;

  return (
    <main>
      <div className="toolbar">
        <h1>Challenges</h1>
        <div className="toolbar-end">
          <Link className="button secondary" href="/admin/recognition/claims">
            Review claims
          </Link>
          <Link className="button" href="/admin/recognition/challenges/new">
            New challenge
          </Link>
        </div>
      </div>
      <p className="muted">
        Things to do, like a step challenge or a training certificate. People claim them in Slack or on the Kudos site, and an admin approves each claim
        {config.pointsEnabled ? " (points, if it has any, are added on approval; only super admins put points on a challenge)" : ""}.
      </p>
      {shown.length === 0 ? (
        <p className="card muted empty">No challenges yet. Add one.</p>
      ) : (
        <div className="card table-card table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Challenge</th>
                <th scope="col">Dates</th>
                <th scope="col">For</th>
                {config.pointsEnabled ? <th scope="col">Points</th> : null}
                <th scope="col">Claims</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link href={`/admin/recognition/challenges/${c.id}`}>
                      <strong>{c.title}</strong>
                    </Link>
                    <span className="muted small"> · {EVIDENCE_LABELS[c.evidence]}</span>
                  </td>
                  <td>{challengeDatesText(c, timeZone)}</td>
                  <td>{c.audience === "everyone" ? "Everyone" : groupNames(groups, c.groupIds) || "No groups yet"}</td>
                  {config.pointsEnabled ? <td>{challengePointsLine(c.points, true)?.replace(" when approved", "") ?? "None"}</td> : null}
                  <td>
                    {count(c.id, "approved")} approved
                    {count(c.id, "submitted") ? (
                      <>
                        {" · "}
                        <Link href={`/admin/recognition/claims?challenge=${c.id}`}>{count(c.id, "submitted")} waiting</Link>
                      </>
                    ) : null}
                  </td>
                  <td>
                    <span className={c.status === "live" ? "pill ok" : "pill"}>{CHALLENGE_STATUS_LABELS[c.status]}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {archived.length > 0 ? (
        <details className="card">
          <summary>Archived challenges ({archived.length})</summary>
          <ul>
            {archived.map((c) => (
              <li key={c.id}>
                <Link href={`/admin/recognition/challenges/${c.id}`}>{c.title}</Link>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </main>
  );
}
