"use client";

import { useState } from "react";
import type { KudosGroup, QrCode, QrMode, QrScope } from "@/lib/domain/types";
import { DEFAULT_HEADLINES, DEFAULT_PROMPTS } from "@/lib/qr/codes";
import { MAX_QR_HEADLINE, MAX_QR_LABEL } from "@/lib/qr/text";

/**
 * The QR code editor's fields: name (admins only), who uses it (teammates signed in, or visitors:
 * always moderated), whether teammates' notes are moderated, who can be recognized (everyone,
 * groups or people), and the page's headline and prompt.
 */
export function QrCodeFields({
  code,
  groups,
  people,
}: {
  code: QrCode | null;
  groups: readonly Pick<KudosGroup, "id" | "name" | "memberIds">[];
  people: readonly { id: string; name: string }[];
}) {
  const [mode, setMode] = useState<QrMode>(code?.mode ?? "external");
  const [scope, setScope] = useState<QrScope>(code?.scope ?? "everyone");
  const picked = new Set(code?.personIds ?? []);
  return (
    <>
      {code ? <input type="hidden" name="id" value={code.id} /> : null}
      <label className="field">
        <span>Name (only admins see it)</span>
        <input name="label" required maxLength={MAX_QR_LABEL} defaultValue={code?.label ?? ""} placeholder="e.g. Front desk, Lobby poster" />
      </label>
      <fieldset className="field">
        <legend>Who scans it</legend>
        <label className="field inline">
          <input type="radio" name="mode" value="external" checked={mode === "external"} onChange={() => setMode("external")} />{" "}
          <span>
            Visitors and customers: no sign-in; every note waits for an admin to approve it before it&apos;s posted
          </span>
        </label>
        <label className="field inline">
          <input type="radio" name="mode" value="internal" checked={mode === "internal"} onChange={() => setMode("internal")} />{" "}
          <span>Teammates: they sign in with Google, and it&apos;s sent as a kudos from them (no points)</span>
        </label>
        {mode === "internal" ? (
          <label className="field inline">
            <input type="checkbox" name="moderated" defaultChecked={code?.mode === "internal" ? code.moderated : false} />{" "}
            <span>An admin approves each one before it&apos;s posted</span>
          </label>
        ) : (
          <p className="muted small">Visitors&apos; notes are always approved by an admin first.</p>
        )}
      </fieldset>
      <fieldset className="field">
        <legend>Who can be recognized</legend>
        {(["everyone", "groups", "people"] as const).map((s) => (
          <label key={s} className="field inline">
            <input type="radio" name="scope" value={s} checked={scope === s} onChange={() => setScope(s)} />{" "}
            <span>{s === "everyone" ? "Everyone on the team" : s === "groups" ? "Members of these groups" : "Only these people"}</span>
          </label>
        ))}
        {scope === "groups" ? (
          groups.length === 0 ? (
            <p className="muted small">No groups yet. Add them in People → Groups.</p>
          ) : (
            <ul className="check-list">
              {groups.map((g) => (
                <li key={g.id}>
                  <label>
                    <input type="checkbox" name="groupIds" value={g.id} defaultChecked={code?.groupIds.includes(g.id) ?? false} /> {g.name}{" "}
                    <span className="muted small">
                      ({g.memberIds.length} {g.memberIds.length === 1 ? "person" : "people"})
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )
        ) : null}
        {scope === "people" ? (
          <ul className="check-list qr-people">
            {people.map((p) => (
              <li key={p.id}>
                <label>
                  <input type="checkbox" name="personIds" value={p.id} defaultChecked={picked.has(p.id)} /> {p.name}
                </label>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="muted small">Up to 20 people show as buttons on the page; more than that, people type a name to search.</p>
      </fieldset>
      <label className="field">
        <span>Headline (optional)</span>
        <input name="headline" maxLength={MAX_QR_HEADLINE} defaultValue={code?.headline ?? ""} placeholder={DEFAULT_HEADLINES[mode]} />
      </label>
      <label className="field">
        <span>Prompt (optional)</span>
        <input name="prompt" maxLength={MAX_QR_HEADLINE} defaultValue={code?.prompt ?? ""} placeholder={DEFAULT_PROMPTS[mode]} />
      </label>
      <label className="field inline">
        <input type="checkbox" name="active" defaultChecked={code?.active ?? true} /> <span>On (scanning it opens the form)</span>
      </label>
    </>
  );
}
