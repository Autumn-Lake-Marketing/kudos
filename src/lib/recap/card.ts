import type { MessageTemplate } from "@/lib/domain/types";
import type { Block } from "@/lib/slack/client";
import { escapeMrkdwn, joinNames, mention } from "@/lib/slack/mrkdwn";
import { formatCalendarDate } from "@/lib/time/zoned";
import type { PeopleById, WeeklyRecap } from "./recap";
import type { WeekWindow } from "./week";

export const SHOUT_OUT_LIMIT = 10;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function who(people: PeopleById, personId: string): string {
  const p = people.get(personId);
  return p ? mention(p) : "*a teammate*";
}

export function weekLabel(window: Pick<WeekWindow, "startDate" | "lastDate">): string {
  const sameYear = window.startDate.year === window.lastDate.year;
  const start = formatCalendarDate(window.startDate, sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
  const end = formatCalendarDate(window.lastDate, { month: "short", day: "numeric", year: "numeric" });
  return `${start} – ${end}`;
}

/** The weekly recognition recap card for the kudos channel. */
export function weeklyRecapCard(
  recap: WeeklyRecap,
  window: Pick<WeekWindow, "startDate" | "lastDate">,
  people: PeopleById,
  values: MessageTemplate[],
): { text: string; blocks: Block[] } {
  const label = weekLabel(window);
  const header: Block = { type: "header", text: { type: "plain_text", text: "📣 Weekly recognition recap", emoji: true } };
  const dates: Block = { type: "context", elements: [{ type: "mrkdwn", text: label }] };

  if (recap.totalKudos === 0) {
    const text = "No kudos were shared last week. Who helped you out? Thank them with `/kudos @teammate your message`.";
    return { text: `Weekly recognition recap (${label}): no kudos yet`, blocks: [header, dates, { type: "section", text: { type: "mrkdwn", text } }] };
  }

  const blocks: Block[] = [
    header,
    dates,
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*${plural(recap.totalKudos, "kudos", "kudos")}* shared · *${plural(recap.peopleRecognized, "teammate")}* recognized · *${plural(recap.givers, "person", "people")}* giving thanks`,
      },
    },
  ];

  if (recap.mvps.length > 0) {
    const top = recap.mvps[0]!;
    const names = joinNames(recap.mvps.map((m) => who(people, m.personId)));
    const title = recap.mvps.length > 1 ? "Kudos MVPs" : "Kudos MVP";
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: `:trophy: *${title}:* ${names}, with ${plural(top.received, "kudos", "kudos")} from ${plural(top.distinctGivers, "person", "people")}${recap.mvps.length > 1 ? " each" : ""}`,
      },
    });
  }

  if (recap.topValues.length > 0) {
    const byId = new Map(values.map((v) => [v.id, v]));
    const lines = recap.topValues.map((t) => {
      const v = byId.get(t.templateId);
      // Admin-entered: escaped so a value named "<!channel>" can't ping everyone every week.
      return `${v ? escapeMrkdwn(v.emoji) : "•"} *${v ? escapeMrkdwn(v.name) : "A value"}* · ${t.count}`;
    });
    blocks.push({ type: "section", text: { type: "mrkdwn", text: `*Top values*\n${lines.join("\n")}` } });
  }

  if (recap.topEarners && recap.topEarners.length > 0) {
    const lines = recap.topEarners.map((t, i) => `${["🥇", "🥈", "🥉"][i] ?? "•"} ${who(people, t.personId)} · ${plural(t.earned, "point")}`);
    blocks.push({ type: "section", text: { type: "mrkdwn", text: `*Top point earners*\n${lines.join("\n")}` } });
  }

  const shown = recap.shoutOuts.slice(0, SHOUT_OUT_LIMIT).map((s) => `${who(people, s.personId)} (${s.received})`);
  const more = recap.shoutOuts.length - shown.length;
  blocks.push({
    type: "section",
    text: { type: "mrkdwn", text: `*Shout-outs*\n${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}` },
  });
  blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: "Keep it going this week with `/kudos`" }] });

  return { text: `Weekly recognition recap (${label}): ${plural(recap.totalKudos, "kudos", "kudos")} shared`, blocks };
}
