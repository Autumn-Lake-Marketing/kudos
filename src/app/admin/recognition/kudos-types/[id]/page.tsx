import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { KudosTypeEditor } from "@/components/admin/KudosTypeEditor";
import { requireAdminPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import { adminTitleFrom } from "@/lib/meta/page-titles";
import { saveKudosTypeAction } from "../../actions";

export const dynamic = "force-dynamic";

/** The tab: its title (for an admin), else "Kudos type". */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return adminTitleFrom("Kudos type", async (store) => (await store.getKudosType(id))?.title);
}

export default async function EditKudosTypePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  const { id } = await params;
  await requireAdminPage(`/admin/recognition/kudos-types/${id}`);
  const store = await getUserStore();
  const type = await store.getKudosType(id);
  if (!type) notFound();
  const saved = (await searchParams).saved === "1";
  return (
    <main>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/admin/recognition/kudos-types">Kudos types</Link> <span aria-hidden="true">/</span> {type.title}
      </nav>
      <h1>{type.title}</h1>
      {saved ? <p className="result">Saved.</p> : null}
      <KudosTypeEditor action={saveKudosTypeAction} type={type} imageUrl={store.kudosTypeImageUrl(type)} />
    </main>
  );
}
