import type { Metadata } from "next";
import Link from "next/link";
import { requireAdminPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import { textColorFor, typeMessages, typeOptionLabel } from "@/lib/kudos/types";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Kudos types" };

/** Admin > Recognition > Kudos types: what people pick when they give kudos (a card, ready-to-send messages and GIFs). */
export default async function KudosTypesPage() {
  await requireAdminPage("/admin/recognition/kudos-types");
  const store = await getUserStore();
  const [types, gifCounts] = await Promise.all([store.listKudosTypes({ includeInactive: true }), store.curatedGifCounts()]);
  return (
    <main>
      <div className="toolbar">
        <h1>Kudos types</h1>
        <div className="toolbar-end">
          <Link className="button" href="/admin/recognition/kudos-types/new">
            Add a kudos type
          </Link>
        </div>
      </div>
      <p className="muted">
        What people pick in Slack&apos;s Give kudos form. Each type fills in a ready-to-send message (they can edit it), posts its card as
        a picture and offers its GIFs. Admins-only types show only for admins, and the server checks again when it&apos;s sent.
      </p>
      {types.length === 0 ? (
        <p className="card muted empty">No kudos types yet. Add one.</p>
      ) : (
        <div className="card table-card table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Card</th>
                <th scope="col">Kudos type</th>
                <th scope="col">Messages</th>
                <th scope="col">GIFs</th>
                <th scope="col">Who can use it</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {types.map((t) => {
                const url = store.kudosTypeImageUrl(t);
                const gifs = gifCounts.get(t.id) ?? 0;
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
                        <strong>{typeOptionLabel(t)}</strong>
                      </Link>
                      {t.builtinKey ? <span className="muted small"> · built-in</span> : null}
                    </td>
                    <td>{typeMessages(t).length}</td>
                    <td>{gifs === 0 ? <span className="muted">None</span> : gifs}</td>
                    <td>{t.permission === "admins_only" ? <span className="pill">Admins only</span> : "Everyone"}</td>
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
