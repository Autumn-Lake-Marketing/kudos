import type { Metadata } from "next";
import Link from "next/link";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { QR_MODE_LABELS } from "@/lib/qr/codes";
import { qrHashKey, turnstileKeys } from "@/lib/qr/config";
import { scopeSummary } from "@/lib/qr/summary";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "QR codes" };

/**
 * Admin > Recognition > QR codes (every admin): the codes, who scans each (teammates or visitors),
 * who can be recognized, and whether it's on. Each code's page has the downloads, the poster,
 * rotate and turn off.
 */
export default async function QrCodesPage() {
  await requireAdminPage("/admin/recognition/qr-codes");
  const store = await getUserStore();
  const [codes, groups, waiting] = await Promise.all([store.listQrCodes(), store.listGroups(), store.listQrRecognitions({ statuses: ["pending"] })]);
  const waitingByCode = new Map<string, number>();
  for (const r of waiting) waitingByCode.set(r.qrCodeId, (waitingByCode.get(r.qrCodeId) ?? 0) + 1);
  const keyMissing = qrHashKey() === null;
  const turnstile = turnstileKeys() !== null;
  return (
    <main>
      <div className="toolbar">
        <h1>QR codes</h1>
        <div className="toolbar-end">
          <Link className="button secondary" href="/admin/recognition/qr-inbox">
            QR inbox{waiting.length > 0 ? ` (${waiting.length})` : ""}
          </Link>
          <Link className="button" href="/admin/recognition/qr-codes/new">
            New QR code
          </Link>
        </div>
      </div>
      <p className="muted">
        Print a code at a desk, on a poster or on a receipt. Teammates scan it to send a kudos; visitors and customers scan it to thank someone on the
        team, and an admin approves each note before it&apos;s shared in Slack.
      </p>
      {keyMissing ? (
        <p className="notice warn" role="status">
          QR pages are off until <code>KUDOS_QR_HASH_KEY</code> is set on the server: until then every code shows that it isn&apos;t active.
        </p>
      ) : null}
      {!turnstile ? (
        <p className="muted small">Bot check: Cloudflare Turnstile isn&apos;t set up, so visitor forms rely on the hidden field, the form timer and the rate limits.</p>
      ) : null}
      {codes.length === 0 ? (
        <p className="card muted empty">No QR codes yet. Add one.</p>
      ) : (
        <div className="card table-card table-scroll">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Who scans it</th>
                <th>Who can be recognized</th>
                <th>Waiting</th>
                <th>Status</th>
                <th>Added</th>
              </tr>
            </thead>
            <tbody>
              {codes.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link href={`/admin/recognition/qr-codes/${c.id}`}>{c.label}</Link>
                  </td>
                  <td>
                    {QR_MODE_LABELS[c.mode]}
                    {c.mode === "internal" && c.moderated ? <span className="muted small"> · approved first</span> : null}
                  </td>
                  <td>{scopeSummary(c, groups)}</td>
                  <td>{waitingByCode.get(c.id) ?? 0}</td>
                  <td>{c.active ? <span className="pill">On</span> : <span className="pill warn">Off</span>}</td>
                  <td className="muted small">{formatDate(c.createdAt, appTimezone())}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
