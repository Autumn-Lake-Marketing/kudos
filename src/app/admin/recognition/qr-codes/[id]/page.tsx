import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { QrCodeFields } from "@/components/admin/QrCodeFields";
import { isCountedPerson } from "@/lib/awards/rules";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { formatDateTime } from "@/lib/format";
import { adminTitleFrom } from "@/lib/meta/page-titles";
import { QR_MODE_LABELS } from "@/lib/qr/codes";
import { qrHashKey, qrPublicUrl } from "@/lib/qr/config";
import { requestOrigin } from "@/lib/qr/origin";
import { qrName } from "@/lib/qr/scope";
import { scopeSummary } from "@/lib/qr/summary";
import { rotateQrCodeAction, saveQrCodeAction, setQrCodeActiveAction } from "../actions";

export const dynamic = "force-dynamic";

/** The tab: its label (for an admin), else "QR code". */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return adminTitleFrom("QR code", async (store) => (await store.getQrCode(id))?.label);
}

/** One QR code (every admin): its address, the image downloads and poster, rotate, on / off, and the editor. */
export default async function QrCodePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ saved?: string }> }) {
  const { id } = await params;
  await requireAdminPage(`/admin/recognition/qr-codes/${id}`);
  const store = await getUserStore();
  const code = await store.getQrCode(id);
  if (!code) notFound();
  const [groups, people] = await Promise.all([store.listGroups(), store.listPeople()]);
  const pickable = people.filter(isCountedPerson).map((p) => ({ id: p.id, name: qrName(p) })).sort((a, b) => a.name.localeCompare(b.name));
  const url = qrPublicUrl(code.token, await requestOrigin());
  const base = `/admin/recognition/qr-codes/${code.id}`;
  const saved = (await searchParams)?.saved === "1";
  return (
    <main>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/admin/recognition/qr-codes">QR codes</Link> <span aria-hidden="true">/</span> {code.label}
      </nav>
      <div className="toolbar">
        <h1>{code.label}</h1>
        <div className="toolbar-end">{code.active ? <span className="pill">On</span> : <span className="pill warn">Off</span>}</div>
      </div>
      {saved ? (
        <p className="notice success" role="status">
          Added. Download the code or print the poster.
        </p>
      ) : null}
      {qrHashKey() === null ? (
        <p className="notice warn" role="status">
          QR pages are off until <code>KUDOS_QR_HASH_KEY</code> is set on the server.
        </p>
      ) : null}
      <div className="qr-admin">
        <section className="card qr-admin-image">
          {/* eslint-disable-next-line @next/next/no-img-element -- our own admin-only SVG route */}
          <img src={`${base}/qr.svg?v=${encodeURIComponent(code.token.slice(0, 8))}`} alt={`QR code for ${code.label}`} width={240} height={276} />
          <p className="qr-admin-downloads">
            <a className="button primary" href={`${base}/qr.png`} download>
              Download PNG
            </a>
            <a className="button secondary" href={`${base}/qr.svg?download=1`} download>
              Download SVG
            </a>
            <Link className="button secondary" href={`${base}/poster`}>
              Print a poster
            </Link>
          </p>
        </section>
        <section className="card">
          <h2>Details</h2>
          <dl className="facts">
            <dt>Who scans it</dt>
            <dd>
              {QR_MODE_LABELS[code.mode]}
              {code.mode === "internal" ? (code.moderated ? " · an admin approves each one first" : " · posted at once") : ""}
            </dd>
            <dt>Who can be recognized</dt>
            <dd>{scopeSummary(code, groups)}</dd>
            <dt>Added</dt>
            <dd>
              {formatDateTime(code.createdAt, appTimezone())}
              {code.createdBy ? ` by ${code.createdBy}` : ""}
            </dd>
            {code.rotatedAt ? (
              <>
                <dt>New code made</dt>
                <dd>{formatDateTime(code.rotatedAt, appTimezone())}</dd>
              </>
            ) : null}
          </dl>
          {url ? (
            <label className="field">
              <span>Page address (anyone with it can open the form: share it only by printing the code)</span>
              <input readOnly value={url} className="mono" />
            </label>
          ) : (
            <p className="muted small">Set NEXT_PUBLIC_SITE_URL to show the page address.</p>
          )}
          <div className="qr-admin-actions">
            <ActionForm
              action={setQrCodeActiveAction}
              submitLabel={code.active ? "Turn off" : "Turn on"}
              variant="secondary"
              confirmText={code.active ? "Turn this code off? Scanning it will show that it isn't active until you turn it on again." : undefined}
            >
              <input type="hidden" name="id" value={code.id} />
              <input type="hidden" name="active" value={code.active ? "0" : "1"} />
            </ActionForm>
            <ActionForm
              action={rotateQrCodeAction}
              submitLabel="Make a new code"
              variant="secondary"
              confirmText="Make a new code? Every printed copy of this one stops working at once, so you'll need to print it again."
            >
              <input type="hidden" name="id" value={code.id} />
            </ActionForm>
          </div>
        </section>
      </div>
      <section className="card">
        <h2>Edit</h2>
        <ActionForm action={saveQrCodeAction} submitLabel="Save" className="settings-form">
          <QrCodeFields code={code} groups={groups} people={pickable} />
        </ActionForm>
      </section>
    </main>
  );
}
