import type { Metadata } from "next";
import Link from "next/link";
import { KudosTypeEditor } from "@/components/admin/KudosTypeEditor";
import { requireAdminPage } from "@/lib/auth/guards";
import { saveKudosTypeAction } from "../../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Add a kudos type" };

export default async function NewKudosTypePage() {
  await requireAdminPage("/admin/recognition/kudos-types/new");
  return (
    <main>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/admin/recognition/kudos-types">Kudos types</Link> <span aria-hidden="true">/</span> New kudos type
      </nav>
      <h1>Add a kudos type</h1>
      <KudosTypeEditor action={saveKudosTypeAction} type={null} imageUrl={null} />
      <p className="muted">Save the kudos type first, then add its GIFs.</p>
    </main>
  );
}
