import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CuratedGifManager } from "@/components/admin/CuratedGifManager";
import { KudosTypeEditor } from "@/components/admin/KudosTypeEditor";
import { MAX_CURATED_GIFS } from "@/lib/data/store";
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
  const gifs = await store.listCuratedGifs({ kind: "type", typeId: type.id }, { includeInactive: true });
  const saved = (await searchParams).saved === "1";
  return (
    <main>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/admin/recognition/kudos-types">Kudos types</Link> <span aria-hidden="true">/</span> {type.title}
      </nav>
      <h1>{type.title}</h1>
      {saved ? <p className="result">Saved.</p> : null}
      <KudosTypeEditor action={saveKudosTypeAction} type={type} imageUrl={store.kudosTypeImageUrl(type)} />
      <CuratedGifManager
        owner={type.id}
        gifs={gifs}
        urlOf={(g) => store.curatedGifUrl(g)}
        max={MAX_CURATED_GIFS}
        title="Curated GIFs"
        intro="The GIFs people can pick when they give this type: up to 3 at a time in the order below, and Shuffle shows the next ones. Turned-off GIFs aren't offered."
      />
    </main>
  );
}
