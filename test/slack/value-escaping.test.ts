import { describe, expect, it } from "vitest";
import type { MessageTemplate, Person } from "@/lib/domain/types";
import { weeklyRecapCard } from "@/lib/recap/card";
import { buildWeeklyRecap } from "@/lib/recap/recap";
import { previousWeek } from "@/lib/recap/week";
import { kudosCard, kudosDm } from "@/lib/slack/cards";
import { handleInteraction, helpText } from "@/lib/slack/handlers";
import { KUDOS_MODAL_CALLBACK_ID } from "@/lib/slack/ids";
import { kudosModal } from "@/lib/slack/views";
import { KUDOS_CHANNEL, setup } from "./fixtures";

/** An admin-entered template meant to ping the whole channel (label, emoji and text). */
const NASTY: MessageTemplate = {
  id: "00000000-0000-4000-8000-0000000000ff",
  name: "<!channel> Team",
  emoji: "<!here>",
  description: "",
  templateText: "<!everyone> thanks for ___",
  sortOrder: 0,
  isActive: true,
};
const person = (id: string, slack: string): Person => ({ id, slackUserId: slack, email: null, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false });
const giver = person("p1", "U1");
const alice = person("p2", "U2");

const pings = (text: string) => /<!(channel|here|everyone)>/.test(text);

describe("F28: template labels, emoji and text can't ping anyone", () => {
  it("the kudos card and its DM never show the template at all", () => {
    const input = { giver, recipients: [alice], message: "thanks", contextPermalink: null };
    const card = kudosCard(input);
    const dm = kudosDm({ ...input, recipient: alice, cardPermalink: null, points: 0 });
    for (const text of [JSON.stringify(card), JSON.stringify(dm)]) {
      expect(pings(text)).toBe(false);
      expect(text).not.toContain("Team");
    }
  });

  it("template text put in the message is escaped when the form is sent, like anything typed", async () => {
    const { deps, store, slack, flush } = setup();
    store.values.push({ ...NASTY });
    await handleInteraction(deps, {
      type: "view_submission",
      user: { id: "U0GIVER" },
      view: {
        id: "V0NASTY",
        callback_id: KUDOS_MODAL_CALLBACK_ID,
        private_metadata: JSON.stringify({ source: "modal", templateId: NASTY.id, rev: 1 }),
        state: {
          values: {
            recipients: { value: { selected_users: ["U0ALICE"] } },
            message_1: { value: { value: NASTY.templateText.replace("___", "the launch") } },
          },
        },
      },
    });
    await flush();
    expect(store.kudos[0]).toMatchObject({ templateId: NASTY.id, message: "&lt;!everyone&gt; thanks for the launch" });
    for (const post of slack.posted) {
      expect(pings(JSON.stringify(post))).toBe(false);
      expect(JSON.stringify(post)).not.toContain("Team");
    }
    expect(slack.postsTo(KUDOS_CHANNEL)).toHaveLength(1);
  });

  it("the form's buttons are plain text (Slack never turns plain text into a mention)", () => {
    const view = kudosModal([NASTY], { source: "modal" }) as { blocks: { block_id?: string; elements?: { text?: { type: string; text: string } }[] }[] };
    const row = view.blocks.find((b) => b.block_id === "templates")!;
    expect(row.elements![0]!.text).toEqual({ type: "plain_text", text: "<!here> <!channel> Team", emoji: true });
    // And the template text never goes into the form until someone clicks it.
    expect(JSON.stringify(view)).not.toContain("<!everyone>");
  });

  it("the weekly recap never shows the template", () => {
    const now = new Date("2026-11-15T06:00:00Z");
    const week = previousWeek(now, "Asia/Hebron");
    const kudos = [{ id: "k1", giverId: "p1", recipientIds: ["p2"], templateId: NASTY.id, message: "x", source: "modal" as const, contextPermalink: null, slackChannelId: null, slackMessageTs: null, createdAt: new Date(week.start.getTime() + 3600_000) }];
    const recap = buildWeeklyRecap(kudos, week, null);
    const card = weeklyRecapCard(recap, week, new Map([giver, alice].map((p) => [p.id, p])));
    expect(pings(JSON.stringify(card))).toBe(false);
    expect(JSON.stringify(card)).not.toContain("Team");
  });

  it("the /kudos help lists no templates", () => {
    expect(pings(helpText({ hasTemplates: true }))).toBe(false);
    expect(helpText({ hasTemplates: true })).not.toContain("Team");
  });
});
