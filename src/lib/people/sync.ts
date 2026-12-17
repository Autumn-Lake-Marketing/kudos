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
    isGuest: Boolean(user.is_restricted || user.is_ultra_restricted),
    slackTeamId: user.team_id?.trim() || null,
  };
}

/**
 * The workspace kudos belong to: KUDOS_SLACK_TEAM_ID, or the bot's own (auth.test). If auth.test
 * fails this throws, so nobody new is let in unchecked (the caller's save fails instead).
 */
export async function workspaceTeamId(slack: SlackClient): Promise<string | null> {
  return process.env.KUDOS_SLACK_TEAM_ID?.trim() || (await slack.getTeamId());
}

export type Outsider = "guest" | "external";

/** Slack guests and people from another organization (Slack Connect) are never teammates here. */
export function outsider(person: { isGuest?: boolean; slackTeamId?: string | null }, teamId: string | null): Outsider | null {
  if (teamId && person.slackTeamId && person.slackTeamId !== teamId) return "external";
  if (person.isGuest) return "guest";
  return null;
}

/**
 * What gets saved for a Slack profile: an outsider is never active, is marked `isGuest` (so
 * `is_member()` refuses them whatever else happens), and is only updated, never added.
 */
function directoryInput(input: SlackPersonInput, teamId: string | null): { input: SlackPersonInput; create: boolean } {
  return outsider(input, teamId) ? { input: { ...input, isActive: false, isGuest: true }, create: false } : { input, create: true };
}

/** The workspace, or undefined when it can't be checked right now (auth.test failed). */
export async function workspaceOrUnknown(slack: SlackClient): Promise<string | null | undefined> {
  try {
    return await workspaceTeamId(slack);
  } catch (error) {
    console.error("couldn't check the Slack workspace (auth.test)", error instanceof Error ? error.message : typeof error);
    return undefined;
  }
}

/**
 * Saves a profile from a Slack event (team_join / user_change) under the same rules as a sync.
 * If the workspace can't be checked, nobody new is added and an existing row can only be demoted
 * (left, or became a guest): someone a sync excluded is never made active or a teammate again
 * until the workspace can be checked.
 */
export async function savePersonFromEvent(deps: { store: KudosStore; slack: SlackClient }, user: SlackUser): Promise<Person | null> {
  const teamId = await workspaceOrUnknown(deps.slack);
  if (teamId !== undefined) {
    const saved = directoryInput(slackUserToPerson(user), teamId);
    return (await deps.store.upsertPersonFromSlack(saved.input, { create: saved.create })).person;
  }
  const [existing] = await deps.store.getPeopleBySlackIds([user.id]);
  if (!existing) return null;
  const input = slackUserToPerson(user);
  const isGuest = Boolean(existing.isGuest || input.isGuest);
  return (await deps.store.upsertPersonFromSlack({ ...input, isGuest, isActive: existing.isActive && input.isActive && !isGuest }, { create: false })).person;
}

/**
 * Returns people for the given Slack ids, fetching and saving anyone we haven't seen yet
 * (so kudos work before the first full sync). A guest or someone from another organization is
 * not added: they come back unsaved (no id, inactive, `isGuest` / their team) so the caller can
 * say why they can't take part.
 */
export async function ensurePeople(
  deps: { store: KudosStore; slack: SlackClient },
  slackUserIds: string[],
): Promise<Map<string, Person>> {
  const unique = [...new Set(slackUserIds)];
  const known = await deps.store.getPeopleBySlackIds(unique);
  const bySlackId = new Map(known.map((p) => [p.slackUserId as string, p]));
  let teamId: string | null | undefined;
  let checked = false;
  for (const id of unique) {
    if (bySlackId.has(id)) continue;
    const user = await deps.slack.getUser(id);
    if (!user) continue;
    if (!checked) {
      teamId = await workspaceOrUnknown(deps.slack);
      checked = true;
    }
    // The workspace can't be checked right now: nobody new is let in (they read as "not found").
    if (teamId === undefined) continue;
    const saved = directoryInput(slackUserToPerson(user), teamId);
    const { person } = await deps.store.upsertPersonFromSlack(saved.input, { create: saved.create });
    bySlackId.set(id, person ?? { id: "", ...saved.input });
  }
  return bySlackId;
}

export interface SyncSummary {
  added: number;
  updated: number;
  deactivated: number;
  skippedBots: number;
  /** Guests and people from other organizations not added (one already in the directory is deactivated). */
  skippedGuests: number;
}

/** Full Slack user sync (admin button / test mode). Bots, guests and other organizations are skipped. */
export async function syncSlackUsers(deps: { store: KudosStore; slack: SlackClient }): Promise<SyncSummary> {
  const summary: SyncSummary = { added: 0, updated: 0, deactivated: 0, skippedBots: 0, skippedGuests: 0 };
  const teamId = await workspaceTeamId(deps.slack);
  for (const user of await deps.slack.listUsers()) {
    if (isBotUser(user)) {
      summary.skippedBots += 1;
      continue;
    }
    const saved = directoryInput(slackUserToPerson(user), teamId);
    const { person, created } = await deps.store.upsertPersonFromSlack(saved.input, { create: saved.create });
    if (!person) {
      summary.skippedGuests += 1;
      continue;
    }
    if (created) summary.added += 1;
    else summary.updated += 1;
    if (!saved.input.isActive) summary.deactivated += 1;
  }
  return summary;
}
