/**
 * A teammate's own delivery details, on the server: what their forms start with, and the review step
 * for the signed-in person (never a person id from the browser).
 */
import "server-only";
import type { DeliveryResult, ReviewResult } from "@/components/address/DeliveryForm";
import type { SessionUser } from "@/lib/auth/authorize";
import { getSessionUser } from "@/lib/auth/session";
import { getPointsWriter, getUserStore } from "@/lib/data";
import type { KudosStore } from "@/lib/data/store";
import type { ConfirmedDelivery, DeliveryDetails, Person } from "@/lib/domain/types";
import { deliveryInput, detailsOf, emptyDelivery, firstDeliveryError, readDeliveryInput, type DeliveryInput } from "./delivery";
import { lastShipping } from "./last-order";
import { confirmDelivery, personReviewer, reviewDelivery } from "./review";

export interface DeliveryPrefill {
  initial: DeliveryInput;
  /** Their saved address, or null when they have none. */
  saved: DeliveryDetails | null;
  source: "saved" | "last-order" | "none";
}

/**
 * Their saved address; else their last shipped order's (from before addresses were saved: the fields it
 * never had stay empty and are asked for); else just their name. `store` reads as them (RLS); `me` is the
 * teammate the server matched to the sign-in.
 */
export async function deliveryPrefill(store: KudosStore, me: Pick<Person, "id" | "realName" | "displayName">): Promise<DeliveryPrefill> {
  const saved = await store.getSavedAddress(me.id);
  if (saved) return { initial: deliveryInput(saved.delivery), saved: detailsOf(saved.delivery), source: "saved" };
  const last = await lastShipping(await getPointsWriter(), me.id);
  if (last) return { initial: deliveryInput(last), saved: null, source: "last-order" };
  return { initial: emptyDelivery(me.realName ?? me.displayName), saved: null, source: "none" };
}

export const PREFILL_TEXT: Readonly<Record<DeliveryPrefill["source"], string | null>> = {
  saved: "Filled in from your saved address. Change anything that's different this time.",
  "last-order": "Filled in from your last order. Check it and add what's missing.",
  none: null,
};

/** The signed-in, active teammate, or why not. */
export async function signedInTeammate(): Promise<{ ok: true; user: SessionUser & { email: string }; me: Person; store: KudosStore } | { ok: false; message: string }> {
  const user = await getSessionUser();
  if (!user?.email || !user.emailVerified) return { ok: false, message: "Please sign in first." };
  const store = await getUserStore();
  const me = await store.getPersonByEmail(user.email);
  if (!me?.isActive || me.isBot || me.isGuest) return { ok: false, message: "We couldn't match your sign-in to a teammate in the directory." };
  return { ok: true, user: { ...user, email: user.email }, me, store };
}

/** A review by `checkedBy`, as the forms show it. */
export async function reviewAs(checkedBy: string, input: unknown): Promise<ReviewResult> {
  // A server action's argument can be anything: only the fields' text is read.
  const sent = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const values = readDeliveryInput((f) => (typeof sent[f] === "string" ? sent[f] : ""));
  try {
    const result = await reviewDelivery(await getPointsWriter(), checkedBy, values);
    return result.ok ? result : { ok: false, message: firstDeliveryError(result.errors)!.message, errors: result.errors };
  } catch (error) {
    console.error("address review failed", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "We couldn't check the address. Please try again." };
  }
}

export async function reviewMine(input: unknown): Promise<ReviewResult> {
  const who = await signedInTeammate();
  return who.ok ? reviewAs(personReviewer(who.me.id), input) : who;
}

/** The reviewed delivery details of a submitted form, or what to tell them. */
export async function submittedDelivery(writer: KudosStore, checkedBy: string, formData: FormData): Promise<{ ok: true; delivery: ConfirmedDelivery } | { ok: false; result: NonNullable<DeliveryResult> }> {
  const get = (name: string) => formData.get(name)?.toString() ?? "";
  const confirmed = await confirmDelivery(writer, checkedBy, get("addressCheckId"), readDeliveryInput(get));
  if (confirmed.ok) {
    // Google couldn't confirm it, so it goes through only when they said it's right.
    if (confirmed.delivery.validation !== "unconfirmed" || get("addressIsRight") === "on") return confirmed;
    return { ok: false, result: { ok: false, message: "This address couldn't be confirmed. Tick that it's right, or go back and change it." } };
  }
  return { ok: false, result: { ok: false, message: confirmed.message, reviewAgain: true, ...(confirmed.errors ? { errors: confirmed.errors } : {}) } };
}
