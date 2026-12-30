import { addCuratedGifAction, moveCuratedGifAction, removeCuratedGifAction, updateCuratedGifAction } from "@/app/admin/recognition/gif-actions";
import { ActionForm } from "@/components/ActionForm";
import type { CuratedGif } from "@/lib/domain/types";
import { GIF_LICENSE_HELP } from "@/lib/gifs/settings";

/**
 * A curated GIF list (a kudos type's, or the pool for Kudos's own posts): each GIF with its alt
 * text and on / off, Move up / down, Remove; then add one (upload, or a GIF link). Every change is
 * one server action (admins only); the order is the order the form offers them in.
 */
export function CuratedGifManager({
  owner,
  gifs,
  urlOf,
  max,
  title,
  intro,
}: {
  /** "announcement", or the kudos type's id. */
  owner: string;
  gifs: CuratedGif[];
  urlOf: (gif: CuratedGif) => string | null;
  max: number;
  title: string;
  intro: string;
}) {
  const full = gifs.length >= max;
  return (
    <section className="card gif-manager" aria-labelledby={`gifs-${owner}`}>
      <h2 id={`gifs-${owner}`}>{title}</h2>
      <p className="muted">{intro}</p>
      <p className="muted small">
        {gifs.length} of {max}. {GIF_LICENSE_HELP}
      </p>
      {gifs.length === 0 ? (
        <p className="muted empty">No GIFs yet.</p>
      ) : (
        <ol className="gif-list">
          {gifs.map((g, i) => {
            const url = urlOf(g);
            return (
              <li key={g.id} className="gif-row">
                {/* eslint-disable-next-line @next/next/no-img-element -- our Storage or an allowlisted GIF host. */}
                {url ? <img src={url} alt={g.alt || "GIF"} className="gif-thumb" loading="lazy" referrerPolicy="no-referrer" /> : <span className="gif-thumb" />}
                <ActionForm action={updateCuratedGifAction} submitLabel="Save" variant="secondary" className="gif-edit">
                  <input type="hidden" name="owner" value={owner} />
                  <input type="hidden" name="id" value={g.id} />
                  <label className="field">
                    <span>Alt text (what it shows)</span>
                    <input name="alt" defaultValue={g.alt} maxLength={200} placeholder="e.g. Two people high-fiving" />
                  </label>
                  <label className="check">
                    <input type="checkbox" name="isActive" defaultChecked={g.isActive} /> On
                  </label>
                </ActionForm>
                <div className="gif-row-actions">
                  {i > 0 ? (
                    <ActionForm action={moveCuratedGifAction} submitLabel="Move up" variant="secondary">
                      <input type="hidden" name="owner" value={owner} />
                      <input type="hidden" name="id" value={g.id} />
                      <input type="hidden" name="move" value="up" />
                    </ActionForm>
                  ) : null}
                  {i < gifs.length - 1 ? (
                    <ActionForm action={moveCuratedGifAction} submitLabel="Move down" variant="secondary">
                      <input type="hidden" name="owner" value={owner} />
                      <input type="hidden" name="id" value={g.id} />
                      <input type="hidden" name="move" value="down" />
                    </ActionForm>
                  ) : null}
                  <ActionForm action={removeCuratedGifAction} submitLabel="Remove" variant="secondary" confirmText="Remove this GIF? Kudos already sent with it keep it.">
                    <input type="hidden" name="owner" value={owner} />
                    <input type="hidden" name="id" value={g.id} />
                  </ActionForm>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {full ? (
        <p className="muted small">That&apos;s the most. Remove one to add another.</p>
      ) : (
        <ActionForm action={addCuratedGifAction} submitLabel="Add GIF" resetOnSuccess className="settings-form gif-add">
          <input type="hidden" name="owner" value={owner} />
          <label className="field">
            <span>Upload a GIF (GIF, WebP, PNG or JPEG, up to 2 MB)</span>
            <input name="gif" type="file" accept="image/gif,image/webp,image/png,image/jpeg" />
          </label>
          <label className="field">
            <span>Or paste a GIF link (https, a .gif on GIPHY or KLIPY)</span>
            <input name="url" type="url" inputMode="url" placeholder="https://media.giphy.com/media/…/giphy.gif" maxLength={1000} />
          </label>
          <label className="field">
            <span>Alt text (what it shows)</span>
            <input name="alt" maxLength={200} placeholder="e.g. Confetti falling" />
          </label>
        </ActionForm>
      )}
    </section>
  );
}
