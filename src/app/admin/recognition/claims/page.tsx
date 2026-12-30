import type { Metadata } from "next";
import Link from "next/link";
import { requireAdminPage } from "@/lib/auth/guards";
import { CLAIM_STATUS_LABELS } from "@/lib/challenges/rules";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import type { ClaimStatus } from "@/lib/domain/types";
import { formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Challenge claims" };

const FILTERS = ["submitted", "approved", "rejected", "withdrawn", "all"] as const;
type Filter = (typeof FILTERS)[number];
const FILTER_LABELS: Record<Filter, string> = { submitted: "Waiting", approved: "Approved", rejected: "Not approved", withdrawn: "Withdrawn", all: "All" };

/** Admin > Recognition > Challenge claims: the review queue (waiting first), by status and challenge. Every admin. */
export default async function ClaimsPage({ searchParams }: { searchParams?: Promise<{ status?: string; challenge?: string }> } = {}) {
  await requireAdminPage("/admin/recognition/claims");
  const params = (await searchParams) ?? {};
  const filter: Filter = (FILTERS as readonly string[]).includes(params.status ?? "") ? (params.status as Filter) : "submitted";
  const store = await getUserStore();
  const timeZone = appTimezone();
  const [claims, challenges, people] = await Promise.all([
    store.listChallengeClaims(params.challenge ? { challengeIds: [params.challenge] } : {}),
    store.listChallenges(),
    store.listPeople(),
  ]);
  const titles = new Map(challenges.map((c) => [c.id, c.title]));
  const byPerson = new Map(people.map((p) => [p.id, p]));
  const shown = filter === "all" ? claims : claims.filter((x) => x.status === (filter as ClaimStatus));
  // Waiting: oldest first (first come, first reviewed); the rest newest first.
  if (filter === "submitted") shown.reverse();
  const count = (f: Filter) => (f === "all" ? claims.length : claims.filter((x) => x.status === f).length);
  const href = (f: Filter) => `/admin/recognition/claims?status=${f}${params.challenge ? `&challenge=${encodeURIComponent(params.challenge)}` : ""}`;

  return (
    <main>
      <h1>Challenge claims</h1>
      <p className="muted">
        Approve or reject each claim (here, or with the buttons in your Slack DMs). The person gets a DM with the result. Nobody reviews their own claim.
        {params.challenge ? (
          <>
            {" "}
            Showing <strong>{titles.get(params.challenge) ?? "one challenge"}</strong> · <Link href="/admin/recognition/claims">all challenges</Link>
          </>
        ) : null}
      </p>
      <nav className="category-tabs" aria-label="Filter claims">
        {FILTERS.map((f) => (
          <Link key={f} href={href(f)} className={f === filter ? "chip selected" : "chip"} aria-current={f === filter ? "page" : undefined}>
            {FILTER_LABELS[f]} <span>{count(f)}</span>
          </Link>
        ))}
      </nav>
      {shown.length === 0 ? (
        <p className="card muted empty">Nothing here{filter === "submitted" ? ". All caught up!" : "."}</p>
      ) : (
        <div className="card table-card table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Challenge</th>
                <th scope="col">Sent</th>
                <th scope="col">Evidence</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((x) => (
                <tr key={x.id}>
                  <td>
                    <Link href={`/admin/recognition/claims/${x.id}`}>
                      <strong>{byPerson.get(x.personId)?.realName ?? byPerson.get(x.personId)?.displayName ?? "Someone"}</strong>
                    </Link>
                  </td>
                  <td>{titles.get(x.challengeId) ?? "A challenge"}</td>
                  <td>{formatDate(x.createdAt, timeZone)}</td>
                  <td>{[x.evidenceUrl ? "Link" : null, x.evidencePath ? "File" : null].filter(Boolean).join(" + ") || "None"}</td>
                  <td>
                    <span className={x.status === "approved" ? "pill ok" : x.status === "submitted" ? "pill warn" : "pill"}>{CLAIM_STATUS_LABELS[x.status]}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
