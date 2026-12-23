/**
 * Every Block Kit builder in src/lib/slack and src/lib/redemptions/notify.ts, run on messy input
 * (120-character names with emoji and <>&, long notes, every status) through the shared guard.
 * Everything that goes through FakeSlackClient is checked too (the recap, celebrations and kudos
 * cards in their own flow tests); this file covers each builder on its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import type { Person, Prize, Redemption, RedemptionStatus } from "@/lib/domain/types";
import { lowBalanceMessage } from "@/lib/redemptions/balance";
import { adminRequestMessage, newRequestNotice, redeemAnotherButton, statusDm } from "@/lib/redemptions/notify";
import { buildFakeData } from "@/lib/seed/fake-data";
import { assertValidBlocks } from "@/lib/slack/blockkit";
import { kudosCard, kudosDm } from "@/lib/slack/cards";
import { confirmView, noticeModal, nothingToRedeemModal, redeemModal } from "@/lib/slack/redeem";
import { redeemButtons } from "@/lib/slack/shop";
import { builtinKudosTypes } from "@/lib/kudos/types";
import { kudosModal, kudosModalAfterType, modalType, type ModalPoints } from "@/lib/slack/views";

const NASTY = `Deluxe 🎁 <Team> & "Friends" weekend ${"✨ extra ".repeat(20)}`.slice(0, 120);
const STATUSES: RedemptionStatus[] = ["requested", "approved", "ordered", "shipped", "delivered", "declined", "cancelled"];

let store: MemoryStore;
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos.example.com");
  store = MemoryStore.fromFakeData(buildFakeData());
});
afterEach(() => vi.unstubAllEnvs());

function redemption(status: RedemptionStatus, extra: Partial<Redemption> = {}): Redemption {
  const base = store.redemptions.find((r) => r.status === status) ?? store.redemptions[0]!;
  return {
    ...base,
    status,
    prizeName: NASTY,
    optionLabel: "$25 <gift> & more 🎉",
    adminNote: `Sorry <@U0> & co. ${"x".repeat(3100)}`,
    answers: [{ label: "Size 👕", value: "M & <L>" }],
    ...extra,
  };
}
const person = (over: Partial<Person> = {}): Person => ({ ...store.people[0]!, displayName: NASTY, ...over });

describe("redemption messages (notify.ts)", () => {
  it("the requester's DM for every status, with and without a gift card code or link, and cancellable", () => {
    for (const status of STATUSES) {
      assertValidBlocks(statusDm(redemption(status), null));
      assertValidBlocks(statusDm(redemption(status), null, { cancellable: true }));
      assertValidBlocks(statusDm(redemption(status, { trackingUrl: "https://track.example.com/1" }), "CODE-<&>-1234"));
      assertValidBlocks(statusDm(redemption(status), "https://gift.example.com/r/abc"));
    }
  });

  it("declined and cancelled DMs offer Redeem another reward with no value (Slack refuses an empty one)", () => {
    for (const status of ["declined", "cancelled"] as const) {
      const json = JSON.stringify(statusDm(redemption(status), null).blocks);
      expect(json).toContain("Redeem another reward");
      expect(json).not.toContain('"value":""');
    }
    expect(redeemAnotherButton()).not.toHaveProperty("value");
  });

  it("the admins' message for every status, with a note, a decider, a balance and shipping", () => {
    const decider = person({ slackUserId: "U0ADMIN" });
    for (const status of STATUSES) {
      for (const type of ["gift_card", "custom", "apparel"] as const) {
        const r = redemption(status, { shipping: { name: "Fake", line1: "1 Example St", line2: null, city: "Sampletown <&>", region: "R", postalCode: "00000", country: "Example", phone: "+1 555" } });
        assertValidBlocks(adminRequestMessage(r, { requester: person(), decider, prize: { type }, note: `Approval note ${"y".repeat(3100)}`, balanceUsd: 12.5 }));
        assertValidBlocks(adminRequestMessage(r, { requester: null }));
      }
    }
    assertValidBlocks(newRequestNotice(redemption("requested"), person(), "A note"));
  });

  it("a long note full of & is cut without leaving half an &amp; (review r1)", () => {
    const dm = statusDm(redemption("declined", { adminNote: "&".repeat(1000) }), null);
    const note = JSON.stringify(dm.blocks).match(/Note from the team:\*([^"]*)"/)![1]!;
    expect(note.endsWith("&amp;")).toBe(true);
    assertValidBlocks(dm);
  });

  it("the low balance alert", () => {
    assertValidBlocks(lowBalanceMessage(12.34, 100));
  });
});

describe("Slack builders (src/lib/slack)", () => {
  const prizes = (): Prize[] => store.prizes.map((p) => ({ ...p, name: NASTY, description: `${NASTY} ${"d".repeat(400)}` }));
  const ctx = (list: Prize[]) => ({ prizes: list, available: 10_000, dollarsPerPoint: 0.1, approvalMode: "manual" as const });

  it("the redeem modal, its notice, the nothing-to-redeem view and the confirm view", () => {
    const list = prizes().filter((p) => p.type !== "apparel");
    for (const p of list) assertValidBlocks(redeemModal(ctx(list), p.id), "modal");
    assertValidBlocks(redeemModal(ctx(list), null), "modal");
    assertValidBlocks(noticeModal("Redeem a reward", "Points are off."), "modal");
    assertValidBlocks(nothingToRedeemModal(), "modal");
    const gift = list.find((p) => p.type === "gift_card")!;
    const plan = { prizeId: gift.id, denominationId: gift.denominations[0]!.id, amountCents: null, answers: [{ label: "Note <&>", value: "🎉" }], key: "0123456789abcdef0123" };
    assertValidBlocks(confirmView(gift, plan, 250, 1000), "modal");
    assertValidBlocks(confirmView(gift, { ...plan, denominationId: null, amountCents: 2550 }, 255, 1000, true), "modal");
  });

  it("the /kudos-prizes Redeem buttons", () => {
    assertValidBlocks(redeemButtons(prizes()));
  });

  it("the kudos card and DM", () => {
    const [giver, a, b] = store.people;
    const input = { giver: { ...giver!, displayName: NASTY }, recipients: [a!, b!], message: `Thanks <@U1> & 🎉 ${"m".repeat(990)}`, contextPermalink: "https://example.slack.com/archives/C1/p1" };
    assertValidBlocks(kudosCard(input));
    assertValidBlocks(kudosDm({ ...input, recipient: a!, cardPermalink: "https://example.slack.com/archives/C1/p2", points: 25 }));
    assertValidBlocks(kudosDm({ ...input, recipient: a!, cardPermalink: null }));
  });

  it("the kudos form, before and after a type is picked, Another wording and No type", async () => {
    const points: ModalPoints = { options: [0, 10, 25, 50], remaining: 100, allowance: 100, resetsOn: { year: 2026, month: 12, day: 1 }, period: "monthly" };
    const all = builtinKudosTypes().map((t) => ({ ...t, title: t.title, messages: t.messages.map((m) => ({ ...m, body: `${NASTY} ${"m".repeat(900)}` })) }));
    const types = all.map(modalType).map((t) => ({ ...t, title: NASTY.slice(0, 40) }));
    const view = kudosModal({ source: "modal" }, { recipientSlackIds: ["U0ALICE"], message: NASTY, points: 10, types }, points);
    assertValidBlocks(view, "modal");
    assertValidBlocks(kudosModal({ source: "message_shortcut", contextChannelId: "C1", contextMessageTs: "1.2" }), "modal");
    const open = { ...(view as object), id: "V1", state: { values: { card_type: { value: { selected_option: { value: all[0]!.id } } } } } } as never;
    for (const action of [{ kind: "pick", typeId: all[0]!.id }, { kind: "wording", typeId: all[0]!.id }, { kind: "pick", typeId: null }] as const) {
      const after = await kudosModalAfterType(open, action, all, types, points);
      expect(after, action.kind).not.toBeNull();
      assertValidBlocks(after!, "modal");
    }
  });
});
