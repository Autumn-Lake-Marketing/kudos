"use client";

import { useRef, useState } from "react";
import type { ActionResult } from "@/app/admin/actions";
import { ALLOWED_IMAGE_TYPES, MAX_IMAGE_BYTES } from "@/lib/points/prize-form";
import { PHOTO_CAP_TEXT } from "@/lib/points/prize-photos";

/**
 * "Add photos" on a prize's gallery: the picked files go up one per request (addPrizePhotoAction),
 * so each request stays far under the upload limit whatever the admin picks. Each file's result
 * shows; the action's revalidatePath() brings the new photos into the page.
 */
export function PhotoUploader({ prizeId, room, upload }: { prizeId: string; room: number; upload: (prev: ActionResult, formData: FormData) => Promise<ActionResult> }) {
  const [lines, setLines] = useState<{ name: string; ok: boolean; message: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  async function send(form: HTMLFormElement) {
    if (running.current) return;
    const input = form.elements.namedItem("photo") as HTMLInputElement | null;
    const alt = (form.elements.namedItem("alt") as HTMLInputElement | null)?.value ?? "";
    const files = [...(input?.files ?? [])];
    if (files.length === 0) return;
    running.current = true;
    setBusy(true);
    const out: { name: string; ok: boolean; message: string }[] = [];
    let left = room;
    for (const file of files) {
      if (left <= 0) {
        out.push({ name: file.name, ok: false, message: PHOTO_CAP_TEXT });
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        out.push({ name: file.name, ok: false, message: "Each image must be 2 MB or smaller." });
        continue;
      }
      const fd = new FormData();
      fd.set("prizeId", prizeId);
      fd.set("photo", file);
      fd.set("alt", alt);
      let result: ActionResult;
      try {
        result = await upload(null, fd);
      } catch {
        result = { ok: false, message: "Couldn't add the photo. Try again." };
      }
      out.push({ name: file.name, ok: Boolean(result?.ok), message: result?.message ?? "" });
      if (result?.ok) left -= 1;
      setLines([...out]);
    }
    setLines(out);
    form.reset();
    running.current = false;
    setBusy(false);
  }

  if (room <= 0) return <p className="muted small">{PHOTO_CAP_TEXT}</p>;
  return (
    <form
      className="inline-form photo-uploader"
      onSubmit={(event) => {
        event.preventDefault();
        void send(event.currentTarget);
      }}
    >
      <input type="hidden" name="prizeId" value={prizeId} />
      <label className="field inline">
        <span>Add photos</span>
        <input type="file" name="photo" multiple accept={Object.keys(ALLOWED_IMAGE_TYPES).join(",")} required />
      </label>
      <label className="field inline">
        <span>Photo description</span>
        <input name="alt" maxLength={200} placeholder="e.g. Navy T-shirt, front" />
      </label>
      <button type="submit" className="button secondary small" disabled={busy}>
        {busy ? "Uploading…" : "Upload"}
      </button>
      {lines.length > 0 ? (
        <ul className="upload-results small" role="status" aria-live="polite">
          {lines.map((l, i) => (
            <li key={`${l.name}-${i}`} className={l.ok ? "ok" : "result error"}>
              {l.name}: {l.message}
            </li>
          ))}
        </ul>
      ) : null}
    </form>
  );
}
