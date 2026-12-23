/**
 * A challenge's announcement in the kudos channel: posted once when it goes live (with
 * "Submit a claim"), redrawn without the button once it ends or is archived. Service role (it saves
 * the message's ts). Slack failures are returned, never thrown: the challenge is live either way.
 */
import type { KudosStore } from "@/lib/data/store";
import { appTimezone } from "@/lib/config";
import type { SlackClient } from "@/lib/slack/client";
import { challengeAnnouncement } from "@/lib/slack/challenge-messages";
import { announcementGif, postWithGif } from "@/lib/gifs/announce";

export interface AnnounceDeps {
  store: KudosStore;
  slack: SlackClient;
}

async function announcementFor(store: KudosStore, challengeId: string) {
  const [challenge, settings] = await Promise.all([store.getChallenge(challengeId), store.getSettings()]);
  if (!challenge) return null;
  const groups = challenge.audience === "groups" ? await store.listGroups() : [];
  const names = groups.filter((g) => challenge.groupIds.includes(g.id)).map((g) => g.name);
  return { challenge, settings, message: challengeAnnouncement({ challenge, groupNames: names, pointsEnabled: settings.pointsEnabled, timeZone: appTimezone() }) };
}

/**
 * Posts the announcement for a live challenge that announces and hasn't been posted yet. Its ts is
 * saved only while none is (another post that got there first keeps its own); once saved, the
 * challenge is read again and the post redrawn if it ended or was archived meanwhile.
 */
export async function announceChallenge(deps: AnnounceDeps, challengeId: string): Promise<{ posted: boolean; error: string | null }> {
  const found = await announcementFor(deps.store, challengeId);
  if (!found) return { posted: false, error: "challenge not found" };
  const { challenge, settings, message } = found;
  if (challenge.status !== "live" || !challenge.announce || challenge.slackMessageTs) return { posted: false, error: null };
  if (!settings.kudosChannelId) return { posted: false, error: "no kudos channel set" };
  try {
    const posted = await postWithGif(deps.slack, { channel: settings.kudosChannelId, ...message }, await announcementGif(deps.store, "challenges"));
    if (!(await deps.store.setChallengeMessage(challenge.id, posted.channel, posted.ts))) {
      // Another run's post was saved first: this one would be a second, untracked copy.
      await deps.slack.deleteMessage({ channel: posted.channel, ts: posted.ts });
      return { posted: false, error: null };
    }
    const now = await deps.store.getChallenge(challenge.id);
    if (now && now.status !== "live") {
      const redrawn = await refreshChallengeAnnouncement(deps, challenge.id);
      if (redrawn.error) return { posted: true, error: redrawn.error };
    }
    return { posted: true, error: null };
  } catch (error) {
    return { posted: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Redraws a posted announcement as it is now (ended / archived: no button). */
export async function refreshChallengeAnnouncement(deps: AnnounceDeps, challengeId: string): Promise<{ updated: boolean; error: string | null }> {
  const found = await announcementFor(deps.store, challengeId);
  if (!found?.challenge.slackChannelId || !found.challenge.slackMessageTs) return { updated: false, error: null };
  try {
    await deps.slack.updateMessage({ channel: found.challenge.slackChannelId, ts: found.challenge.slackMessageTs, ...found.message });
    return { updated: true, error: null };
  } catch (error) {
    return { updated: false, error: error instanceof Error ? error.message : String(error) };
  }
}
