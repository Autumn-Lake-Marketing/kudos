"use client";

import { useEffect, useState } from "react";
import type { ActionResult } from "@/app/admin/actions";
import { ActionForm } from "@/components/ActionForm";
import { KudosCard } from "@/components/KudosCard";
import type { KudosType } from "@/lib/domain/types";
import {
  cardHeadline,
  KUDOS_TYPE_COLORS,
  KUDOS_TYPE_TITLE_MAX,
  looksLikeBlank,
  MAX_GIF_KEYWORDS_LENGTH,
  MAX_TYPE_EMOJI_LENGTH,
  MAX_TYPE_MESSAGE_LENGTH,
  MAX_TYPE_MESSAGES,
  MESSAGES_HELP,
  PERMISSION_LABELS,
  PLACEHOLDER_MESSAGE,
  PRIVACY_HELP,
  typeMessages,
} from "@/lib/kudos/types";

/**
 * The kudos type editor: title and emoji, a colour (our presets or any colour), a square image
 * (upload, or keep the current one), who may use it, its fully prewritten messages (1–5: add,
 * remove, reorder) and the GIF search words, with a live preview of the card and its first
 * message. Curated GIFs are managed under it (CuratedGifManager), one change at a time.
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
  const [emoji, setEmoji] = useState(type?.emoji ?? "");
  const [color, setColor] = useState(type?.color ?? KUDOS_TYPE_COLORS[0]!.hex);
  const [preview, setPreview] = useState<string | null>(imageUrl);
  const [messages, setMessages] = useState<string[]>(() => {
    const saved = type ? typeMessages(type) : [];
    return saved.length > 0 ? saved : [""];
  });
  const preset = KUDOS_TYPE_COLORS.some((c) => c.hex.toLowerCase() === color.toLowerCase());

  useEffect(() => () => {
    if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview);
  }, [preview]);

  const setMessage = (i: number, text: string) => setMessages((all) => all.map((m, j) => (j === i ? text : m)));
  const move = (i: number, by: -1 | 1) =>
    setMessages((all) => {
      const next = [...all];
      const [m] = next.splice(i, 1);
      next.splice(i + by, 0, m!);
      return next;
    });
  const firstMessage = messages.find((m) => m.trim()) ?? "";

  return (
    <div className="type-editor">
      <ActionForm action={action} submitLabel={type ? "Save kudos type" : "Add kudos type"} className="settings-form">
        {type ? <input type="hidden" name="id" value={type.id} /> : null}
        <div className="template-fields">
          <label className="field emoji">
            <span>Emoji</span>
            <input name="emoji" value={emoji} onChange={(e) => setEmoji(e.target.value)} maxLength={MAX_TYPE_EMOJI_LENGTH} placeholder="🤝" />
          </label>
          <label className="field grow">
            <span>Title</span>
            <input name="title" required maxLength={KUDOS_TYPE_TITLE_MAX} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Teamwork" />
          </label>
        </div>
        <fieldset className="type-messages">
          <legend>Messages</legend>
          <p className="muted small">
            {MESSAGES_HELP} Up to {MAX_TYPE_MESSAGES}; the first one goes in the box, and Another wording moves on to the next. {PRIVACY_HELP}
          </p>
          {messages.map((m, i) => (
            <div key={i} className="type-message">
              <label className="field full">
                <span>Message {i + 1}</span>
                <textarea
                  name="message"
                  rows={3}
                  value={m}
                  maxLength={MAX_TYPE_MESSAGE_LENGTH}
                  required={i === 0}
                  onChange={(e) => setMessage(i, e.target.value)}
                  aria-invalid={looksLikeBlank(m) || undefined}
                  aria-describedby={looksLikeBlank(m) ? `message-blank-${i}` : undefined}
                  placeholder="Thank you for jumping in when it mattered. The whole team is better for it."
                />
              </label>
              {looksLikeBlank(m) ? (
                <p id={`message-blank-${i}`} className="notice small" role="status">
                  {PLACEHOLDER_MESSAGE}
                </p>
              ) : null}
              <div className="type-message-actions">
                <button type="button" className="button secondary small" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move message ${i + 1} up`}>
                  Move up
                </button>
                <button type="button" className="button secondary small" onClick={() => move(i, 1)} disabled={i === messages.length - 1} aria-label={`Move message ${i + 1} down`}>
                  Move down
                </button>
                <button type="button" className="button secondary small" onClick={() => setMessages((all) => all.filter((_, j) => j !== i))} disabled={messages.length === 1} aria-label={`Remove message ${i + 1}`}>
                  Remove
                </button>
              </div>
            </div>
          ))}
          {messages.length < MAX_TYPE_MESSAGES ? (
            <button type="button" className="button secondary" onClick={() => setMessages((all) => [...all, ""])}>
              Add a message
            </button>
          ) : null}
        </fieldset>
        <fieldset className="swatches">
          <legend>Card colour</legend>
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
          <span>Card image, square (PNG, JPEG, GIF or WebP, up to 2 MB){type ? "; leave empty to keep it" : ""}</span>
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
          <span>GIF search words (only used if a GIF service is turned on)</span>
          <input name="gifKeywords" defaultValue={type?.gifKeywords ?? ""} maxLength={MAX_GIF_KEYWORDS_LENGTH} placeholder="e.g. teamwork, high five" />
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
        <p className="muted small">{`${emoji.trim()} ${title.trim()}`.trim() || "Your kudos type"}</p>
        <KudosCard title={title} color={color} headline={cardHeadline(firstMessage) || "Your message goes here"} imageUrl={preview} />
        {firstMessage.trim() ? <p className="kudos-message">{firstMessage.trim()}</p> : null}
      </aside>
    </div>
  );
}
