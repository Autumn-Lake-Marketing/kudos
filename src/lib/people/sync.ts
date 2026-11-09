import type { SlackPersonInput, KudosStore } from "@/lib/data/store";
import type { Person } from "@/lib/domain/types";
import type { SlackClient, SlackUser } from "@/lib/slack/client";

/** Slackbot is a "user" but never a person. */
const SLACKBOT_ID = "USLACKBOT";

export function isBotUser(user: SlackUser): boolean {
  return Boolean(user.is_bot) || user.id === SLACKBOT_ID;
}

export function slackUserToPerson(user: SlackUser): SlackPersonInput {
  const profile = user.profile ?? {};
  const realName = profile.real_name?.trim() || user.real_name?.trim() || null;
  const displayName = profile.display_name?.trim() || realName || user.name?.trim() || user.id;
  return {
    slackUserId: user.id,
    email: profile.email?.trim().toLowerCase() || null,
    displayName,
    realName,
    avatarUrl: profile.image_72 || null,
    title: profile.title?.trim() || null,
    isActive: !user.deleted,
    isBot: isBotUser(user),
  };
}

/**
 * Returns people for the given Slack ids, fetching and saving anyone we haven't seen yet
 * (so kudos work before the first full sync).
 */
export async function ensurePeople(
  deps: { store: KudosStore; slack: SlackClient },
  slackUserIds: string[],
): Promise<Map<string, Person>> {
  const unique = [...new Set(slackUserIds)];
  const known = await deps.store.getPeopleBySlackIds(unique);
  const bySlackId = new Map(known.map((p) => [p.slackUserId as string, p]));
  for (const id of unique) {
    if (bySlackId.has(id)) continue;
    const user = await deps.slack.getUser(id);
    if (!user) continue;
    const { person } = await deps.store.upsertPersonFromSlack(slackUserToPerson(user));
    bySlackId.set(id, person);
  }
  return bySlackId;
}

export interface SyncSummary {
  added: number;
  updated: number;
  deactivated: number;
  skippedBots: number;
}

/** Full Slack user sync (admin button / test mode). Bots are skipped. */
export async function syncSlackUsers(deps: { store: KudosStore; slack: SlackClient }): Promise<SyncSummary> {
  const summary: SyncSummary = { added: 0, updated: 0, deactivated: 0, skippedBots: 0 };
  for (const user of await deps.slack.listUsers()) {
    if (isBotUser(user)) {
      summary.skippedBots += 1;
      continue;
    }
    const input = slackUserToPerson(user);
    const { created } = await deps.store.upsertPersonFromSlack(input);
    if (created) summary.added += 1;
    else summary.updated += 1;
    if (!input.isActive) summary.deactivated += 1;
  }
  return summary;
}
