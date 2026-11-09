import "server-only";
import { isDemoMode } from "@/lib/demo";
import { demoDeps } from "@/lib/demo-deps";
import { WebSlackClient, type SlackClient } from "@/lib/slack/client";
import { requireEnv } from "@/lib/supabase/env";
import { createUserSupabase } from "@/lib/supabase/server";
import type { KudosStore } from "./store";
import { SupabaseStore } from "./supabase-store";

/** Store for the signed-in user: Supabase with their session, so RLS decides what they see. */
export async function getUserStore(): Promise<KudosStore> {
  if (isDemoMode()) return demoDeps().store;
  return new SupabaseStore(await createUserSupabase());
}

/**
 * For admin server actions (call assertAdmin() first): the admin's own RLS-scoped store plus
 * the Slack bot client for test-mode runs and user sync.
 */
export async function getAdminDeps(): Promise<{ store: KudosStore; slack: SlackClient }> {
  if (isDemoMode()) return demoDeps();
  return {
    store: await getUserStore(),
    slack: new WebSlackClient(requireEnv("SLACK_BOT_TOKEN", process.env.SLACK_BOT_TOKEN)),
  };
}
