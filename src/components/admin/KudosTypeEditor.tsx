"use client";

import { useEffect, useState } from "react";
import type { ActionResult } from "@/app/admin/actions";
import { ActionForm } from "@/components/ActionForm";
import { KudosCard } from "@/components/KudosCard";
import type { KudosType } from "@/lib/domain/types";
import { KUDOS_TYPE_COLORS, KUDOS_TYPE_TITLE_MAX, PERMISSION_LABELS } from "@/lib/kudos/types";

/**
 * The kudos type editor: title, a colour (our presets or any colour), a square image (upload, or
 * keep the current one) and who may use it, with a live preview of the card as it will look.
 */
export function KudosTypeEditor({
  action,
  type,
  imageUrl,
}: {
  action: (prev: ActionResult, formData: FormData) => Promise<ActionResult>;
  type: KudosType | null;
  imageUrl: string | null;
}) {
  const [title, setTitle] = useState(type?.title ?? "");
  const [color, setColor] = useState(type?.color ?? KUDOS_TYPE_COLORS[0]!.hex);
  const [preview, setPreview] = useState<string | null>(imageUrl);
  const preset = KUDOS_TYPE_COLORS.some((c) => c.hex.toLowerCase() === color.toLowerCase());

  useEffect(() => () => {
    if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview);
  }, [preview]);

  return (
    <div className="type-editor">
      <ActionForm action={action} submitLabel={type ? "Save card" : "Add card"} className="settings-form">
        {type ? <input type="hidden" name="id" value={type.id} /> : null}
        <label className="field">
          <span>Title</span>
          <input name="title" required maxLength={KUDOS_TYPE_TITLE_MAX} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Above and beyond" />
        </label>
        <fieldset className="swatches">
          <legend>Colour</legend>
          {KUDOS_TYPE_COLORS.map((c) => (
            <label key={c.hex} className="swatch" title={c.name}>
              <input type="radio" name="color" value={c.hex} checked={color.toLowerCase() === c.hex.toLowerCase()} onChange={() => setColor(c.hex)} />
              <span style={{ background: c.hex }} aria-label={c.name} />
            </label>
          ))}
          <label className="swatch custom" title="Any colour">
            <input type="color" name="customColor" value={color} onChange={(e) => setColor(e.target.value.toUpperCase())} aria-label="Pick any colour" />
            <span className="small">{preset ? "Custom" : color}</span>
          </label>
          {preset ? null : <input type="hidden" name="color" value={color} />}
        </fieldset>
        <label className="field">
          <span>Square image (PNG, JPEG, GIF or WebP, up to 2 MB){type ? "; leave empty to keep it" : ""}</span>
          <input
            name="image"
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            onChange={(e) => {
              const file = e.target.files?.[0];
              setPreview(file ? URL.createObjectURL(file) : imageUrl);
            }}
          />
        </label>
        <label className="field">
          <span>Who can use it</span>
          <select name="permission" defaultValue={type?.permission ?? "all_members"}>
            {(Object.keys(PERMISSION_LABELS) as (keyof typeof PERMISSION_LABELS)[]).map((p) => (
              <option key={p} value={p}>
                {PERMISSION_LABELS[p]}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" name="isActive" defaultChecked={type?.isActive ?? true} /> Active (people can pick it)
        </label>
      </ActionForm>
      <aside className="type-preview" aria-label="Preview">
        <p className="eyebrow">Preview</p>
        <KudosCard title={title} color={color} headline="Your message goes here" imageUrl={preview} />
      </aside>
    </div>
  );
}
