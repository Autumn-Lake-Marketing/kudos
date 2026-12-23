import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { QrCodeFields } from "@/components/admin/QrCodeFields";
import { isCountedPerson } from "@/lib/awards/rules";
import { requireAdminPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import { qrName } from "@/lib/qr/scope";
import { saveQrCodeAction } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "New QR code" };

/** A new QR code (every admin). */
export default async function NewQrCodePage() {
  await requireAdminPage("/admin/recognition/qr-codes/new");
  const store = await getUserStore();
  const [groups, people] = await Promise.all([store.listGroups(), store.listPeople()]);
  const pickable = people.filter(isCountedPerson).map((p) => ({ id: p.id, name: qrName(p) })).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <main>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/admin/recognition/qr-codes">QR codes</Link> <span aria-hidden="true">/</span> New QR code
      </nav>
      <h1>New QR code</h1>
      <section className="card">
        <ActionForm action={saveQrCodeAction} submitLabel="Add QR code" className="settings-form">
          <QrCodeFields code={null} groups={groups} people={pickable} />
        </ActionForm>
      </section>
    </main>
  );
}
