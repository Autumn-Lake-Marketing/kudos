import "server-only";
import { isCountedPerson } from "@/lib/awards/rules";
import { getSessionUser } from "@/lib/auth/session";
import { getQrStore, getUserStore } from "@/lib/data";
import type { KudosStore } from "@/lib/data/store";
import type { Person, QrCode } from "@/lib/domain/types";
import { qrHashKey } from "./config";
import { isQrToken } from "./token";

/** What the public page, picker and form say. Generic on purpose: never which check failed. */
export const QR_TEXT = {
  inactive: "This code isn't active",
  inactiveHint: "It may have been switched off or replaced. Ask whoever put it up for the current one.",
  thanksVisitor: "Thanks! Your note will be shared after a quick review.",
  thanksReview: "Thanks! It will be shared after a quick review.",
  sent: "Sent! It's on its way to the kudos channel, and they'll get a DM.",
  tryLater: "Sorry, we couldn't send that right now. Please try again later.",
  tooFast: "That was quick! Wait a few seconds, then send it again.",
  expired: "This form expired. Reload the page and try again.",
  signIn: "Please sign in with your work Google account to recognize a teammate.",
  notTeammate: "This code is for teammates. Sign in with your work Google account.",
} as const;

export interface ResolvedQr {
  code: QrCode;
  /** The service role: only handed out once the token found an active code. */
  store: KudosStore;
  key: string;
}

/**
 * The active code for a token, or null for anything else (no key configured, a malformed token,
 * no such token, a rotated token, a code switched off, a read error): the caller shows the same
 * generic page for all of them. This is the only read made before the code is known to be active.
 */
export async function resolveQrCode(token: string): Promise<ResolvedQr | null> {
  const key = qrHashKey();
  if (!key || !isQrToken(token)) return null;
  const store = getQrStore();
  let code: QrCode | null;
  try {
    code = await store.getQrCodeByToken(token);
  } catch (error) {
    console.error("QR code lookup failed", error instanceof Error ? error.name : typeof error);
    return null;
  }
  if (!code || !code.active) return null;
  return { code, store, key };
}

/** The signed-in teammate (internal codes), matched by their verified Google email, or why not. */
export async function qrTeammate(): Promise<{ ok: true; person: Person } | { ok: false; reason: "signed_out" | "not_teammate" }> {
  const user = await getSessionUser();
  if (!user?.email || !user.emailVerified || user.signInMethod === "other") return { ok: false, reason: "signed_out" };
  const person = await (await getUserStore()).getPersonByEmail(user.email).catch(() => null);
  return person && isCountedPerson(person) ? { ok: true, person } : { ok: false, reason: "not_teammate" };
}
