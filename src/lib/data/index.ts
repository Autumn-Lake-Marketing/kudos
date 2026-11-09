import "server-only";
import { getSessionUser } from "@/lib/auth/session";
import { isDemoMode } from "@/lib/demo";
import { demoDeps } from "@/lib/demo-deps";
import { isOpenAccess, isOpenAccessUser } from "@/lib/open-access";
import { WebSlackClient, type SlackClient } from "@/lib/slack/client";
import { requireEnv } from "@/lib/supabase/env";
import { createUserSupabase } from "@/lib/supabase/server";
import { createServiceSupabase } from "@/lib/supabase/service";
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
 * For admin server actions (call assertAdmin() first): the admin's own store (see
 * getUserStore) plus the Slack bot client for test-mode runs and user sync.
 */
export async function getAdminDeps(): Promise<{ store: KudosStore; slack: SlackClient }> {
  if (isDemoMode()) return demoDeps();
  return {
    store: await getUserStore(),
    slack: new WebSlackClient(requireEnv("SLACK_BOT_TOKEN", process.env.SLACK_BOT_TOKEN)),
  };
}
