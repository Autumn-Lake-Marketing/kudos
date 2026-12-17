import "server-only";
import { after } from "next/server";
import { SupabaseStore } from "@/lib/data/supabase-store";
import { requireEnv } from "@/lib/supabase/env";
import { createServiceSupabase } from "@/lib/supabase/service";
import { WebSlackClient } from "./client";
import type { SlackHandlerDeps } from "./handlers";

/** Production wiring for Slack routes and crons: service-role store + real Slack client. */
export function getSlackDeps(): SlackHandlerDeps {
  return {
    store: new SupabaseStore(createServiceSupabase()),
    slack: new WebSlackClient(requireEnv("SLACK_BOT_TOKEN", process.env.SLACK_BOT_TOKEN)),
    defer: (task) =>
      after(async () => {
        try {
          await task();
        } catch (error) {
          console.error("deferred Slack task failed", error);
        }
      }),
  };
}
