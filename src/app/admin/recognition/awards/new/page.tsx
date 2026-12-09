import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { AwardFields } from "@/components/admin/AwardFields";
import { canManageGiving } from "@/lib/auth/authorize";
import { requireAdminPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import { pickablePeople } from "@/lib/groups/form";
import { saveAwardAction } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "New award" };

/** A new spot award (super admins and owners; anyone else goes back to the list). */
export default async function NewAwardPage() {
  const admin = await requireAdminPage("/admin/recognition/awards/new");
  if (!canManageGiving(admin)) redirect("/admin/recognition/awards");
  const store = await getUserStore();
  const [people, config] = await Promise.all([store.listPeople(), store.getPointsConfig()]);
  return (
    <main>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/admin/recognition/awards">Spot awards</Link> <span aria-hidden="true">/</span> New award
      </nav>
      <h1>New award</h1>
      <section className="card">
        <ActionForm action={saveAwardAction} submitLabel="Add award" className="settings-form">
          <AwardFields award={null} people={pickablePeople(people)} pointsEnabled={config.pointsEnabled} />
        </ActionForm>
      </section>
    </main>
  );
}
