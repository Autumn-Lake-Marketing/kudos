import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { requireEnv, supabaseUrl } from "./env";

/**
 * Service-role client for Slack webhooks and cron jobs, which have no signed-in user.
 * Bypasses RLS, so it must only ever be used after the request is verified (Slack signature
 * or cron secret).
 */
export function createServiceSupabase(): SupabaseClient {
  return createClient(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL", supabaseUrl()),
    requireEnv("SUPABASE_SERVICE_ROLE_KEY", process.env.SUPABASE_SERVICE_ROLE_KEY),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}
