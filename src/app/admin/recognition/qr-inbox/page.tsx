import type { Metadata } from "next";
import Link from "next/link";
import { QrDecisionForm } from "@/components/admin/QrDecisionForm";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getNotificationSlack, getUserStore } from "@/lib/data";
import type { QrRecognitionStatus } from "@/lib/domain/types";
import { formatDateTime } from "@/lib/format";
import { REPOST_DAYS } from "@/lib/qr/cron";
import { qrName } from "@/lib/qr/scope";
import { moderateQrAction } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "QR inbox" };

const FILTERS = ["pending", "approved", "rejected", "spam"] as const;
type Filter = (typeof FILTERS)[number];
const FILTER_LABELS: Record<Filter, string> = { pending: "Waiting", approved: "Approved", rejected: "Rejected", spam: "Spam" };
const STATUS_WORDS: Record<QrRecognitionStatus, string> = { pending: "Waiting", approved: "Approved", rejected: "Rejected", spam: "Spam" };
const SHOWN = 100;

/**
 * Admin > Recognition > QR inbox (every admin): notes from QR codes waiting for a moderator (oldest
 * first), and the ones decided. A visitor's email shows here only. Approve shares a visitor's note
 * in the kudos channel and DMs the people it's for; a teammate's note becomes their kudos. Reject
 * and spam post nothing; spam also refuses that device on that code for 24 hours.
 */
export default async function QrInboxPage({ searchParams }: { searchParams?: Promise<{ status?: string }> } = {}) {
  await requireAdminPage("/admin/recognition/qr-inbox");
  const params = (await searchParams) ?? {};
  const filter: Filter = (FILTERS as readonly string[]).includes(params.status ?? "") ? (params.status as Filter) : "pending";
  const store = await getUserStore();
  const timeZone = appTimezone();
  const now = new Date();
  const [notes, waiting, codes, people, channel] = await Promise.all([
    store.listQrRecognitions(filter === "pending" ? { statuses: ["pending"], oldestFirst: true, limit: SHOWN } : { statuses: [filter], limit: SHOWN }),
    filter === "pending" ? Promise.resolve(null) : store.listQrRecognitions({ statuses: ["pending"] }),
    store.listQrCodes(),
    store.listPeople(),
    store.getSettings().then((s) => s.kudosChannelId),
  ]);
  const waitingCount = waiting ? waiting.length : notes.length;
  // The daily run reposts only with Slack set up (the bot token), like the approve action's message.
  const slackReady = getNotificationSlack() !== null;
  const labels = new Map(codes.map((c) => [c.id, c.label]));
  const byPerson = new Map(people.map((p) => [p.id, p]));
  const name = (id: string | null) => (id ? (byPerson.has(id) ? qrName(byPerson.get(id)!) : "Someone") : "Someone");

  return (
    <main>
      <div className="toolbar">
        <h1>QR inbox</h1>
        <div className="toolbar-end">
          <Link className="button secondary" href="/admin/recognition/qr-codes">
            QR codes
          </Link>
        </div>
      </div>
      <p className="muted">
        Notes sent from QR codes wait here (and in admins&apos; Slack DMs) until someone approves them. Nothing from a visitor is posted before that.
      </p>
      <nav className="category-tabs" aria-label="Filter notes">
        {FILTERS.map((f) => (
          <Link key={f} href={`/admin/recognition/qr-inbox?status=${f}`} className={f === filter ? "chip selected" : "chip"} aria-current={f === filter ? "page" : undefined}>
            {FILTER_LABELS[f]}
            {f === "pending" ? <span>{waitingCount}</span> : null}
          </Link>
        ))}
      </nav>
      {notes.length === 0 ? (
        <p className="card muted empty">{filter === "pending" ? "Nothing waiting. All caught up!" : "Nothing here."}</p>
      ) : (
        <ul className="qr-inbox">
          {notes.map((n) => (
            <li key={n.id} className="card">
              <p className="qr-inbox-line">
                {n.mode === "external" ? (
                  <>
                    <strong>{n.submitterName}</strong>
                    {n.submitterOrg ? <span className="muted"> from {n.submitterOrg}</span> : null} <span className="pill">Visitor</span>
                  </>
                ) : (
                  <>
                    <strong>{name(n.giverId)}</strong> <span className="pill">Teammate</span>
                  </>
                )}{" "}
                <span className="muted">recognized</span> <strong>{n.recipientIds.map(name).join(", ")}</strong>
              </p>
              <p className="kudos-message">{n.message}</p>
              <p className="muted small">
                {formatDateTime(n.createdAt, timeZone)} · via {labels.get(n.qrCodeId) ?? "a QR code"}
                {n.submitterEmail ? <> · {n.submitterEmail}</> : null}
              </p>
              {n.status === "pending" ? (
                <QrDecisionForm action={moderateQrAction} id={n.id} external={n.mode === "external"} />
              ) : (
                <p className="small">
                  <strong>{STATUS_WORDS[n.status]}</strong>
                  {n.moderatedByPersonId || n.moderatedBy ? ` by ${n.moderatedByPersonId ? name(n.moderatedByPersonId) : n.moderatedBy}` : ""}
                  {n.moderatedAt ? ` · ${formatDateTime(n.moderatedAt, timeZone)}` : ""}
                  {n.note ? <span className="muted"> · {n.note}</span> : null}
                  {n.status === "approved" && n.mode === "external" && !n.slackMessageTs ? (
                    <span className="muted">
                      {" "}
                      · Not posted in Slack
                      {slackReady && channel && n.moderatedAt && n.moderatedAt.getTime() > now.getTime() - REPOST_DAYS * 86_400_000 ? " yet: the daily run tries again" : ""}
                    </span>
                  ) : null}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
