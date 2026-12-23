"use client";

import { useRef, useState } from "react";
import type { ActionResult } from "@/app/admin/actions";
import { ACTION_FAILED_MESSAGE } from "@/components/ActionForm";
import { MAX_QR_NOTE } from "@/lib/qr/text";

/** Approve / Reject / Mark spam for one waiting note, with an optional note for the other admins. */
export function QrDecisionForm({ action, id, external }: { action: (prev: ActionResult, formData: FormData) => Promise<ActionResult>; id: string; external: boolean }) {
  const [state, setState] = useState<ActionResult>(null);
  const [pending, setPending] = useState(false);
  const running = useRef(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const decision = submitter?.value ?? "";
    if (decision === "spam" && !window.confirm("Mark this as spam? Nothing is posted, and that sender can't send notes on this code for 24 hours.")) return;
    if (decision === "reject" && !window.confirm("Reject this note? Nothing is posted.")) return;
    const data = new FormData(event.currentTarget);
    data.set("decision", decision);
    running.current = true;
    setPending(true);
    try {
      setState(await action(null, data));
    } catch {
      setState({ ok: false, message: ACTION_FAILED_MESSAGE });
    } finally {
      running.current = false;
      setPending(false);
    }
  }

  return (
    <form className="qr-decision" onSubmit={onSubmit}>
      <input type="hidden" name="id" value={id} />
      <label className="field">
        <span className="small">Note for the other admins (optional)</span>
        <input name="note" maxLength={MAX_QR_NOTE} placeholder="e.g. Checked with the front desk" />
      </label>
      <div className="qr-decision-buttons">
        <button type="submit" name="decision" value="approve" className="button primary" disabled={pending}>
          {external ? "Approve and share" : "Approve"}
        </button>
        <button type="submit" name="decision" value="reject" className="button secondary" disabled={pending}>
          Reject
        </button>
        <button type="submit" name="decision" value="spam" className="button secondary danger" disabled={pending}>
          Mark spam
        </button>
      </div>
      {state ? (
        <p className={state.ok ? "notice success" : "notice warn"} role="status">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
