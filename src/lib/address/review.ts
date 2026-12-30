/**
 * The review step, on the server. reviewDelivery() checks what was typed (and asks Google when it's
 * set up), and saves who reviewed it with a hash of exactly what was shown. confirmDelivery() accepts
 * the final submit only when it's one of those, from the same person, within two hours: the browser
 * can't say an address was checked, and changing any field needs a new review.
 */
import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import type { KudosStore } from "@/lib/data/store";
import type { AddressValidation, ConfirmedDelivery, DeliveryDetails } from "@/lib/domain/types";
import { checkDelivery, deliveryKey, firstDeliveryError, type DeliveryErrors, type DeliveryInput } from "./delivery";
import { askGoogle, googleConfig, type GoogleAnswer, type GoogleConfig } from "./google";

export const REVIEW_MAX_AGE_MS = 2 * 60 * 60_000;
/** Google lookups per person; past them a review goes on with the format checks. */
export const GOOGLE_PER_MINUTE = 6;
export const GOOGLE_PER_DAY = 40;

export const REVIEW_AGAIN_TEXT = "The address changed, or its review is too old. Review it again before you confirm.";

/** What the review step shows (safe to send to the person who typed it). */
export interface DeliveryReview {
  checkId: string;
  entered: DeliveryDetails;
  enteredStatus: AddressValidation;
  /** Google's version, when it differs. */
  suggested: DeliveryDetails | null;
  /** Google thinks the building has units and none was given. */
  missingUnit: boolean;
}

/** Who reviews: a teammate for their own order or address, or an admin entering someone else's. */
export const personReviewer = (personId: string) => `person:${personId}`;
export const adminReviewer = (email: string) => `admin:${email.trim().toLowerCase()}`;

const hashOf = (checkId: string, d: DeliveryDetails) => createHash("sha256").update(`${checkId}\n${deliveryKey(d)}`, "utf8").digest("hex");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export interface ReviewOptions {
  /** Tests; default: the environment (null = off). */
  google?: GoogleConfig | null;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export async function reviewDelivery(
  store: KudosStore,
  checkedBy: string,
  input: DeliveryInput,
  options: ReviewOptions = {},
): Promise<{ ok: true; review: DeliveryReview } | { ok: false; errors: DeliveryErrors }> {
  const checked = checkDelivery(input);
  if (!checked.ok) return checked;
  const entered = checked.delivery;
  const google = options.google === undefined ? googleConfig() : options.google;
  const started = await store.startAddressCheck({ checkedBy, wantsGoogle: google !== null, perMinute: GOOGLE_PER_MINUTE, perDay: GOOGLE_PER_DAY });
  const answer: GoogleAnswer = google && started.google ? await askGoogle(entered, google, options) : { kind: "unavailable" };
  const enteredStatus: AddressValidation = answer.kind === "unavailable" ? "format_only" : answer.kind === "confirmed" && answer.entered ? "confirmed" : "unconfirmed";
  const suggested = answer.kind === "confirmed" ? answer.suggested : null;
  await store.finishAddressCheck({
    id: started.id,
    enteredHash: hashOf(started.id, entered),
    enteredStatus,
    suggestedHash: suggested ? hashOf(started.id, suggested) : null,
  });
  return { ok: true, review: { checkId: started.id, entered, enteredStatus, suggested, missingUnit: answer.kind === "unconfirmed" && answer.missingUnit } };
}

export async function confirmDelivery(
  store: KudosStore,
  checkedBy: string,
  checkId: string,
  input: DeliveryInput,
  now: Date = new Date(),
): Promise<{ ok: true; delivery: ConfirmedDelivery } | { ok: false; message: string; errors?: DeliveryErrors }> {
  // The format is checked again here whatever was reviewed: nobody can confirm past it.
  const checked = checkDelivery(input);
  if (!checked.ok) return { ok: false, message: firstDeliveryError(checked.errors)!.message, errors: checked.errors };
  const row = await store.getAddressCheck(checkId);
  if (!row || row.checkedBy !== checkedBy || now.getTime() - row.createdAt.getTime() > REVIEW_MAX_AGE_MS) return { ok: false, message: REVIEW_AGAIN_TEXT };
  const hash = hashOf(checkId, checked.delivery);
  if (row.suggestedHash && same(hash, row.suggestedHash)) return { ok: true, delivery: { ...checked.delivery, validation: "confirmed" } };
  if (same(hash, row.enteredHash)) return { ok: true, delivery: { ...checked.delivery, validation: row.enteredStatus } };
  return { ok: false, message: REVIEW_AGAIN_TEXT };
}
