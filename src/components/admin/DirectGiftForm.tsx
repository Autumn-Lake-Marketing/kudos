"use client";

import { useState } from "react";
import { DeliveryForm, type DeliveryResult, type ReviewResult } from "@/components/address/DeliveryForm";
import { emptyDelivery, type DeliveryInput } from "@/lib/address/delivery";

interface Choice {
  id: string;
  name: string;
}

/**
 * An admin sends a gift: who, what, a note, and where. Either the recipient is asked in Slack, or the
 * admin types the address, with the same fields, checks and review as the checkout. It never shows or
 * changes the recipient's saved address.
 */
export function DirectGiftForm({
  action,
  review,
  requestKey,
  teammates,
  gifts,
}: {
  action: (prev: DeliveryResult, formData: FormData) => Promise<DeliveryResult>;
  review: (input: DeliveryInput) => Promise<ReviewResult>;
  requestKey: string;
  teammates: Choice[];
  gifts: Choice[];
}) {
  const [mode, setMode] = useState<"slack" | "enter">("slack");
  return (
    <DeliveryForm action={action} review={review} initial={emptyDelivery()} deliveryOff={mode === "slack"} submitLabel="Send the gift" confirmLabel="Confirm address and send the gift" autofill={false} resetOnSuccess>
      <input type="hidden" name="requestKey" value={requestKey} />
      <div className="form-grid">
        <label className="field">
          <span>To</span>
          <select name="personId" required defaultValue="">
            <option value="" disabled>
              Pick a teammate
            </option>
            {teammates.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Gift</span>
          <select name="prizeId" required defaultValue="">
            <option value="" disabled>
              Pick a gift
            </option>
            {gifts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field full">
          <span>Note to them (optional)</span>
          <input name="note" maxLength={500} placeholder="Thanks for carrying the launch!" />
        </label>
      </div>
      <fieldset className="address-fields address-mode">
        <legend>Shipping address</legend>
        {/* A plain field carries the choice: the radios only pick it (a form reset can't put them out of step). */}
        <input type="hidden" name="addressMode" value={mode} />
        <label className="check">
          <input type="radio" checked={mode === "slack"} onChange={() => setMode("slack")} /> Ask them in Slack (a DM with “Confirm shipping address”)
        </label>
        <label className="check">
          <input type="radio" checked={mode === "enter"} onChange={() => setMode("enter")} /> I&apos;ll enter it now
        </label>
      </fieldset>
    </DeliveryForm>
  );
}
