import { describe, expect, it } from "vitest";
import type { KudosType, Person } from "@/lib/domain/types";
import { weeklyRecapCard } from "@/lib/recap/card";
import { buildWeeklyRecap } from "@/lib/recap/recap";
import { previousWeek } from "@/lib/recap/week";
import { kudosCard, kudosDm } from "@/lib/slack/cards";
import { handleInteraction, helpText } from "@/lib/slack/handlers";
import { KUDOS_MODAL_CALLBACK_ID } from "@/lib/slack/ids";
import { kudosModal } from "@/lib/slack/views";
import { KUDOS_CHANNEL, setup } from "./fixtures";

/** An admin-entered kudos type meant to ping the whole channel (title, emoji and message). */
const NASTY: KudosType = {
  id: "00000000-0000-4000-8000-0000000000ff",
  title: "<!channel> Team",
  emoji: "<!here>",
  color: "#5B45C9",
  imagePath: null,
  imageUrl: "/kudos-types/star.svg",
  permission: "all_members",
  isActive: true,
  sortOrder: -10,
  builtinKey: null,
  createdBy: "owner@example.com",
  gifKeywords: "",
  legacyValueId: null,
  messages: [{ id: "m1", body: "<!everyone> thanks for the launch", sortOrder: 0 }],
};
const person = (id: string, slack: string): Person => ({ id, slackUserId: slack, email: null, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false });
const giver = person("p1", "U1");
const alice = person("p2", "U2");

const pings = (text: string) => /<!(channel|here|everyone)>/.test(text);

describe("F28: kudos type titles, emoji and messages can't ping anyone", () => {
  it("the kudos card and its DM never show a type label at all", () => {
    const input = { giver, recipients: [alice], message: "thanks", contextPermalink: null };
    const card = kudosCard(input);
    const dm = kudosDm({ ...input, recipient: alice, cardPermalink: null, points: 0 });
    for (const text of [JSON.stringify(card), JSON.stringify(dm)]) {
      expect(pings(text)).toBe(false);
      expect(text).not.toContain("Team");
    }
  });

  it("a type's message put in the box is escaped when the form is sent, like anything typed", async () => {
    const { deps, store, slack, flush } = setup();
    store.kudosTypes.push(structuredClone(NASTY));
    await handleInteraction(deps, {
      type: "view_submission",
      user: { id: "U0GIVER" },
      view: {
        id: "V0NASTY",
        callback_id: KUDOS_MODAL_CALLBACK_ID,
        private_metadata: JSON.stringify({ source: "modal", typeId: NASTY.id, msgIx: 0, rev: 1 }),
        state: {
          values: {
            recipients: { value: { selected_users: ["U0ALICE"] } },
            message_1: { value: { value: NASTY.messages[0]!.body } },
            card_type: { value: { selected_option: { value: NASTY.id } } },
          },
        },
      },
    });
    await flush();
    expect(store.kudos[0]).toMatchObject({ typeId: NASTY.id, message: "&lt;!everyone&gt; thanks for the launch" });
    for (const post of slack.posted) {
      expect(pings(JSON.stringify(post))).toBe(false);
      expect(JSON.stringify(post)).not.toContain("Team");
    }
    expect(slack.postsTo(KUDOS_CHANNEL)).toHaveLength(1);
  });

  it("the form's dropdown is plain text (Slack never turns plain text into a mention)", () => {
    const view = kudosModal({ source: "modal" }, { types: [{ id: NASTY.id, title: NASTY.title, emoji: NASTY.emoji, messageCount: 1 }] }) as {
      blocks: { block_id?: string; element?: { options?: { text?: { type: string; text: string } }[] } }[];
    };
    const select = view.blocks.find((b) => b.block_id === "card_type")!;
    expect(select.element!.options![1]!.text).toEqual({ type: "plain_text", text: "<!here> <!channel> Team", emoji: true });
    // And the message never goes into the form until someone picks the type.
    expect(JSON.stringify(view)).not.toContain("<!everyone>");
  });

  it("the weekly recap never shows the type", () => {
    const now = new Date("2026-11-15T06:00:00Z");
    const week = previousWeek(now, "Asia/Hebron");
    const kudos = [{ id: "k1", giverId: "p1", recipientIds: ["p2"], templateId: null, typeId: NASTY.id, message: "x", source: "modal" as const, contextPermalink: null, slackChannelId: null, slackMessageTs: null, createdAt: new Date(week.start.getTime() + 3600_000) }];
    const recap = buildWeeklyRecap(kudos, week, null);
    const card = weeklyRecapCard(recap, week, new Map([giver, alice].map((p) => [p.id, p])));
    expect(pings(JSON.stringify(card))).toBe(false);
    expect(JSON.stringify(card)).not.toContain("Team");
  });

  it("the /kudos help lists no types", () => {
    expect(pings(helpText({ hasTypes: true }))).toBe(false);
    expect(helpText({ hasTypes: true })).not.toContain("Team");
  });
});
