"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/app/admin/actions";
import { assertAdmin } from "@/lib/auth/guards";
import { getCoachStore } from "@/lib/data";
import { MAX_ACTIVE_TOKENS, newBotToken, parseScopes, tokenProblem } from "@/lib/coach/tokens";

/** A new token's result: the token itself only here, once (the page shows it and forgets it). */
export type TokenActionResult = { ok: boolean; message: string; token?: string } | null;

/**
 * Admin > Settings > Kudos Coach: makes a bot token (admins and super admins; assertAdmin()). The
 * token is 32 random bytes; only its SHA-256 hash and first characters are saved (the service role,
 * after the check). The token goes back to the admin's page once and is never logged or put in a URL.
 */
export async function createBotTokenAction(_prev: TokenActionResult, formData: FormData): Promise<TokenActionResult> {
  const admin = await assertAdmin();
  const name = formData.get("name")?.toString() ?? "";
  const scopes = parseScopes(formData.getAll("scopes").map(String));
  const problem = tokenProblem({ name, scopes });
  if (problem) return { ok: false, message: `${problem}.` };
  const store = getCoachStore();
  try {
    const active = (await store.listBotTokens()).filter((t) => !t.revokedAt).length;
    if (active >= MAX_ACTIVE_TOKENS) return { ok: false, message: `There are already ${MAX_ACTIVE_TOKENS} active tokens. Revoke one first.` };
    const made = newBotToken();
    const saved = await store.createBotToken({ name, prefix: made.prefix, hash: made.hash, scopes, actor: admin.email });
    revalidatePath("/admin/settings/coach");
    return { ok: true, message: `Token made for “${saved.name}”.`, token: made.token };
  } catch (error) {
    console.error("bot token not made", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Couldn't make the token. Please try again." };
  }
}

/** Revokes a token for good (its next call gets 401). Admins and super admins. */
export async function revokeBotTokenAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const id = formData.get("id")?.toString() ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, message: "That token doesn't exist." };
  try {
    const { revoked } = await getCoachStore().revokeBotToken(id, admin.email);
    revalidatePath("/admin/settings/coach");
    return revoked ? { ok: true, message: "Revoked. The bot's next call is refused." } : { ok: true, message: "Already revoked. Nothing changed." };
  } catch (error) {
    console.error("bot token not revoked", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Couldn't revoke the token. Please try again." };
  }
}
