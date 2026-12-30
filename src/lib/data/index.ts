import "server-only";
import { getSessionUser } from "@/lib/auth/session";
import { isDemoMode } from "@/lib/demo";
import { demoDeps } from "@/lib/demo-deps";
import { isOpenAccess, isOpenAccessUser } from "@/lib/open-access";
import { WebSlackClient, type SlackClient } from "@/lib/slack/client";
import { requireEnv } from "@/lib/supabase/env";
import { createUserSupabase } from "@/lib/supabase/server";
import { createServiceSupabase } from "@/lib/supabase/service";
import { celebrationsFor, sessionCelebrations, type OwnCelebrations } from "@/lib/celebrations/member";
import type { KudosStore } from "./store";
import { SupabaseStore } from "./supabase-store";

/**
 * Store for the signed-in user: Supabase with their session, so RLS decides what they see.
 * The staging open-access stand-in has no session for RLS to check, so it reads through the
 * server-only service-role client instead (see src/lib/open-access.ts).
 */
export async function getUserStore(): Promise<KudosStore> {
  if (isDemoMode()) return demoDeps().store;
  if (isOpenAccess() && isOpenAccessUser(await getSessionUser())) {
    return new SupabaseStore(createServiceSupabase());
  }
  return new SupabaseStore(await createUserSupabase());
}

/**
 * For points writes (redeem, approve, decline, adjust): the service-role store, because the
 * Postgres functions that change points, redemptions and stock are executable by the service
 * role only. Call it only after checking the caller on the server (a signed-in teammate acting
 * for themselves, or assertAdmin()), and never pass a person id that came from the browser.
 */
export async function getPointsWriter(): Promise<KudosStore> {
  if (isDemoMode()) return demoDeps().store;
  return new SupabaseStore(createServiceSupabase());
}

/**
 * For the public card picture route only: reads one kudos by its unguessable card token, its card
 * and names (server-side, service role; the route shows only what the kudos channel shows).
 */
export function getCardReader(): KudosStore {
  if (isDemoMode()) return demoDeps().store;
  return new SupabaseStore(createServiceSupabase());
}

/**
 * For the public QR routes only (/q/<token>, its picker and its form): the service role, because
 * visitors have no session and no anon grant exists on any QR table. resolveQrCode() reads the
 * code for the token first; nothing else is read or written unless that code is active. Never
 * hand this store to anything that takes ids from the browser without checking them against the
 * resolved code.
 */
export function getQrStore(): KudosStore {
  if (isDemoMode()) return demoDeps().store;
  return new SupabaseStore(createServiceSupabase());
}

/**
 * For the Kudos Coach connector only: /api/mcp after its bot token check (the token, never a
 * session), and the Coach admin actions (bot tokens, Coach drafts, Special dates) after
 * assertAdmin(). The service role, because the coach tables are written only by service-role
 * functions and the bot has no session. Never hand it ids from a request without checking them.
 */
export function getCoachStore(): KudosStore {
  if (isDemoMode()) return demoDeps().store;
  return new SupabaseStore(createServiceSupabase());
}

/**
 * For the public order status page only (/track/<token>): the service role, because its visitors have no
 * session. The one read is getPublicStatus() by the token's hash, which returns only what the page shows.
 */
export function getStatusReader(): Pick<KudosStore, "getPublicStatus"> {
  if (isDemoMode()) return demoDeps().store;
  return new SupabaseStore(createServiceSupabase());
}

/**
 * For the owner list only (admin_allowlist, read by getOwnerEmails() in src/lib/auth/owners.ts): the
 * service role, because row level security shows the table only to admins and the owner check
 * runs before anyone is known to be one. Nothing else is read through it.
 */
export function getOwnerReader(): Pick<KudosStore, "listOwnerEmails"> {
  if (isDemoMode()) return demoDeps().store;
  return new SupabaseStore(createServiceSupabase());
}

/** Slack client for redemption notifications, or null when the bot token isn't set (nothing is sent). */
export function getNotificationSlack(): SlackClient | null {
  if (isDemoMode()) return demoDeps().slack;
  const token = process.env.SLACK_BOT_TOKEN;
  return token ? new WebSlackClient(token) : null;
}

/**
 * For admin server actions (call assertAdmin() first): the admin's own store (see
 * getUserStore) plus the Slack bot client for test-mode runs and user sync. The Slack client is
 * made only when something reads `slack`, so saving templates, settings, prizes or giving works on a
 * fresh setup without SLACK_BOT_TOKEN; only the Slack actions (sync, test mode, the channel list)
 * then say the token is missing.
 */
export async function getAdminDeps(): Promise<{ store: KudosStore; readonly slack: SlackClient }> {
  if (isDemoMode()) return demoDeps();
  const store = await getUserStore();
  let slack: SlackClient | null = null;
  return {
    store,
    get slack() {
      slack ??= new WebSlackClient(requireEnv("SLACK_BOT_TOKEN", process.env.SLACK_BOT_TOKEN));
      return slack;
    },
  };
}

/**
 * The signed-in requester cancels their own waiting request: kudos_cancel_redemption_for() through
 * the service role (the only role that may run it), with the person the caller matched from the
 * sign-in (`personId`, never from the browser), like checkout. The database still refuses anyone
 * but the requester and anything no longer waiting. kudos_cancel_redemption() (the member-session
 * variant) is service role only since the security pass, so nothing calls it any more.
 */
export async function cancelOwnRedemption(redemptionId: string, personId: string) {
  return (await getPointsWriter()).cancelRedemptionFor({ redemptionId, personId });
}

/**
 * The signed-in teammate's own birthday and celebration switches (/me/celebrations). With a
 * Supabase session: the kudos_*_my_* functions under their own login. Demo mode and the staging
 * open-access stand-in have no session for that, so the person matched from the sign-in
 * (`personId`, never from the browser) goes through the service role with the same checks.
 */
export async function ownCelebrations(personId: string): Promise<OwnCelebrations> {
  if (isDemoMode()) return celebrationsFor(demoDeps().store, personId);
  if (isOpenAccess() && isOpenAccessUser(await getSessionUser())) return celebrationsFor(new SupabaseStore(createServiceSupabase()), personId);
  return sessionCelebrations(new SupabaseStore(await createUserSupabase()));
}
