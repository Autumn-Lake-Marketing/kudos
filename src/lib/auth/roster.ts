import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseStore } from "@/lib/data/supabase-store";
import type { Person } from "@/lib/domain/types";
import type { SlackSignIn } from "./slack-gate";

/**
 * The directory rows a Slack sign-in might be (by its Slack user ids, and by the account email),
 * read through the signed-in user's own client, so row level security (auth_email()) has to let
 * them see the directory first: the website gate is never looser than the database. kudosGate()
 * checks each row again. A read error throws (the page fails; nobody is signed out by a blip).
 */
export async function rosterCandidates(supabase: SupabaseClient, signIns: SlackSignIn[], email: string | null): Promise<Person[]> {
  const store = new SupabaseStore(supabase);
  const slackIds = [...new Set(signIns.map((s) => s.slackUserId))];
  const [bySlackId, byEmail] = await Promise.all([
    slackIds.length > 0 ? store.getPeopleBySlackIds(slackIds) : Promise.resolve([]),
    email ? store.getPersonByEmail(email) : Promise.resolve(null),
  ]);
  return byEmail ? [...bySlackId, byEmail] : bySlackId;
}
