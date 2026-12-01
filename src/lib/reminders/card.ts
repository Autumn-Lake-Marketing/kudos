import type { UpcomingCelebration } from "@/lib/celebrations/upcoming";
import type { Person } from "@/lib/domain/types";
import { plainText } from "@/lib/slack/blockkit";
import type { Block } from "@/lib/slack/client";
import { GIVE_KUDOS_ACTION_ID } from "@/lib/slack/ids";
import { escapeMrkdwn } from "@/lib/slack/mrkdwn";
import { formatCalendarDate } from "@/lib/time/zoned";

const years = (n: number) => `${n} ${n === 1 ? "year" : "years"}`;
/** Names in bold, not @mentions: a reminder shouldn't ping people about their own birthday days ahead. */
const nameOf = (p: Person | undefined) => `*${escapeMrkdwn(p?.realName ?? p?.displayName ?? "A teammate")}*`;

/** One upcoming line: "Thu, Dec 3: :birthday: *Maya*'s birthday" (never an age or birth year). */
export function upcomingLine(u: UpcomingCelebration, people: ReadonlyMap<string, Person>): string {
  const day = formatCalendarDate(u.date, { weekday: "short", month: "short", day: "numeric" });
  const who = nameOf(people.get(u.personId));
  return u.kind === "birthday" ? `• ${day}: :birthday: ${who}'s birthday` : `• ${day}: :confetti_ball: ${who}, ${years(u.years ?? 0)} with the team`;
}

/**
 * The weekly recognition reminder in the channel: a nudge, this week's kudos so far, a Give kudos
 * button (the same action as on kudos cards and the home tab), and the coming week's
 * celebrations for people whose posts are on.
 */
export function kudosReminderCard(input: { kudosThisWeek: number; upcoming: readonly UpcomingCelebration[]; people: ReadonlyMap<string, Person> }): { text: string; blocks: Block[] } {
  const count = input.kudosThisWeek;
  const so = count === 0 ? "No kudos yet this week: be the first!" : `*${count.toLocaleString("en-US")}* kudos shared this week so far.`;
  const blocks: Block[] = [
    { type: "section", text: { type: "mrkdwn", text: `:raised_hands: *Who made your week better?*\nTake a minute to thank a teammate for something they did. ${so}` } },
  ];
  const shown = input.upcoming.filter((u) => u.posted).slice(0, 20);
  if (shown.length > 0) {
    blocks.push({ type: "section", text: { type: "mrkdwn", text: `*Coming up* :calendar:\n${shown.map((u) => upcomingLine(u, input.people)).join("\n")}` } });
  }
  blocks.push({ type: "actions", block_id: "kudos_reminder_actions", elements: [{ type: "button", text: plainText("Give kudos"), action_id: GIVE_KUDOS_ACTION_ID, style: "primary" }] });
  return { text: `Who made your week better? Take a minute to thank a teammate. ${count.toLocaleString("en-US")} kudos shared this week so far.`, blocks };
}

/** The optional DM to a teammate who gave no kudos that week (no points lines, ever; it may arrive the day after). */
export function kudosReminderDm(): { text: string; blocks: Block[] } {
  const text = ":wave: Quick nudge: who's helped you out or done great work lately? Take a minute to recognize them.";
  return {
    text: "Quick nudge: who's helped you out or done great work lately? Take a minute to recognize them.",
    blocks: [
      { type: "section", text: { type: "mrkdwn", text } },
      { type: "actions", block_id: "kudos_reminder_dm_actions", elements: [{ type: "button", text: plainText("Give kudos"), action_id: GIVE_KUDOS_ACTION_ID, style: "primary" }] },
    ],
  };
}
