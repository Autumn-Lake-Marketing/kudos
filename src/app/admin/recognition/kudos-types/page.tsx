import type { Metadata } from "next";
import Link from "next/link";
import { requireAdminPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import { PERMISSION_LABELS, textColorFor } from "@/lib/kudos/types";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Kudos types" };

/** Admin > Recognition > Kudos types: the cards people can pick when they give kudos. */
export default async function KudosTypesPage() {
  await requireAdminPage("/admin/recognition/kudos-types");
  const store = await getUserStore();
  const types = await store.listKudosTypes({ includeInactive: true });
  return (
    <main>
      <div className="toolbar">
        <h1>Kudos types</h1>
        <div className="toolbar-end">
          <Link className="button" href="/admin/recognition/kudos-types/new">
            Add a card
          </Link>
        </div>
      </div>
      <p className="muted">
        The cards people pick in Slack&apos;s Give kudos form. The card is posted as an image with the message. Admins-only cards show only for
        admins, and the server checks again when it&apos;s sent. Message templates are separate (Admin → Templates).
      </p>
      {types.length === 0 ? (
        <p className="card muted empty">No cards yet. Add one.</p>
      ) : (
        <div className="card table-card table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Card</th>
                <th scope="col">Title</th>
                <th scope="col">Who can use it</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {types.map((t) => {
                const url = store.kudosTypeImageUrl(t);
                return (
                  <tr key={t.id}>
                    <td>
                      <span className="type-thumb" style={{ background: t.color, color: textColorFor(t.color) }}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- Storage or site art. */}
                        {url ? <img src={url} alt="" /> : null}
                      </span>
                    </td>
                    <td>
                      <Link href={`/admin/recognition/kudos-types/${t.id}`}>
                        <strong>{t.title}</strong>
                      </Link>
                      {t.builtinKey ? <span className="muted small"> · built-in</span> : null}
                    </td>
                    <td>{PERMISSION_LABELS[t.permission]}</td>
                    <td>{t.isActive ? <span className="pill ok">Active</span> : <span className="pill">Off</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
