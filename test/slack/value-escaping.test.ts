import { describe, expect, it } from "vitest";
import type { MessageTemplate, Person } from "@/lib/domain/types";
import { weeklyRecapCard } from "@/lib/recap/card";
import { buildWeeklyRecap } from "@/lib/recap/recap";
import { previousWeek } from "@/lib/recap/week";
import { kudosCard, kudosDm } from "@/lib/slack/cards";
import { helpText } from "@/lib/slack/handlers";

/** An admin-entered value meant to ping the whole channel. */
const NASTY: MessageTemplate = { id: "v-nasty", name: "<!channel> Team", emoji: "<!here>", description: "", templateText: "<!everyone> thanks", sortOrder: 0, isActive: true };
const person = (id: string, slack: string): Person => ({ id, slackUserId: slack, email: null, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false });
const giver = person("p1", "U1");
const alice = person("p2", "U2");

const pings = (text: string) => /<!(channel|here|everyone)>/.test(text);

describe("F28: value names and emoji can't ping anyone", () => {
  it("in the kudos card and its DM", () => {
    const input = { giver, recipients: [alice], value: NASTY, message: "thanks", contextPermalink: null };
    const card = kudosCard(input);
    const dm = kudosDm({ ...input, recipient: alice, cardPermalink: null, points: 0 });
    for (const text of [JSON.stringify(card), JSON.stringify(dm)]) {
      expect(pings(text)).toBe(false);
      expect(text).toContain("&lt;!channel&gt; Team");
    }
  });

  it("in the weekly recap's top values", () => {
    const now = new Date("2026-11-15T06:00:00Z");
    const week = previousWeek(now, "Asia/Hebron");
    const kudos = [{ id: "k1", giverId: "p1", recipientIds: ["p2"], templateId: NASTY.id, message: "x", source: "modal" as const, contextPermalink: null, slackChannelId: null, slackMessageTs: null, createdAt: new Date(week.start.getTime() + 3600_000) }];
    const recap = buildWeeklyRecap(kudos, week, [NASTY], null);
    const card = weeklyRecapCard(recap, week, new Map([giver, alice].map((p) => [p.id, p])), [NASTY]);
    expect(pings(JSON.stringify(card))).toBe(false);
    expect(JSON.stringify(card)).toContain("&lt;!here&gt; *&lt;!channel&gt; Team*");
  });

  it("in the /kudos help's value list", () => {
    expect(pings(helpText([NASTY]))).toBe(false);
  });
});
