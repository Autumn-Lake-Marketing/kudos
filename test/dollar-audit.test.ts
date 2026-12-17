// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BulkPointsForm } from "@/components/admin/BulkPointsForm";
import { buildKudosContext, KudosItem } from "@/components/KudosItem";
import { PointsField } from "@/components/PointsField";
import type { Kudos, Person, Prize } from "@/lib/domain/types";
import { builtinKudosTypes } from "@/lib/kudos/types";
import { pointsFieldCaption } from "@/lib/points/entry";
import { kudosCard, kudosDm } from "@/lib/slack/cards";
import { handleEvent } from "@/lib/slack/handlers";
import { redeemModal } from "@/lib/slack/redeem";
import { pointsReply } from "@/lib/slack/shop";
import { setup } from "./slack/fixtures";

/**
 * The money rules (Avi, locked) outside the Slack give form (its own tests cover it): dollars show
 * only to super admins in the give flow, and to everyone only when redeeming a gift card. The
 * kudos post and DM, the feed, balances and the App Home, and Admin → Points → Give points for
 * anyone but a super admin, never show "$". /rewards is the Rewards store build's (not here).
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DOLLARS = /\$\s?\d/;
const person = (id: string, slack: string): Person => ({ id, slackUserId: slack, email: `${id}@example.com`, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false });
const [giver, alice, bob] = [person("gil", "U0GIVER"), person("alice", "U0ALICE"), person("bob", "U0BOB")];

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos.example.com"));
afterEach(() => vi.unstubAllEnvs());

describe("never dollars", () => {
  it("the kudos post and each DM (points are in the DM only, as points)", () => {
    const input = { giver, recipients: [alice, bob], message: "Thanks!", contextPermalink: null, card: { title: "Big win", imageUrl: "https://kudos.example.com/api/cards/0123456789abcdef0123456789abcdef" } };
    expect(JSON.stringify(kudosCard(input))).not.toMatch(DOLLARS);
    const dm = JSON.stringify(kudosDm({ ...input, recipient: alice, cardPermalink: null, points: 5000 }));
    expect(dm).toContain("5,000 points");
    expect(dm).not.toMatch(DOLLARS);
  });

  it("the web feed", () => {
    const ctx = buildKudosContext([giver, alice], "Asia/Hebron", new Date(), { types: builtinKudosTypes(), imageUrl: (t) => t.imageUrl });
    const kudos: Kudos = { id: "k", giverId: "gil", recipientIds: ["alice"], templateId: null, typeId: "kudos-type-big-win", message: "Shipped it!", source: "modal", contextPermalink: null, slackChannelId: null, slackMessageTs: null, createdAt: new Date() };
    expect(renderToStaticMarkup(createElement(KudosItem, { kudos, ctx }))).not.toMatch(DOLLARS);
  });

  it("/kudos-balance and the App Home, for a member and a super admin", async () => {
    const s = setup();
    s.store.settings.dollarsPerPoint = 0.1;
    await s.store.upsertPersonFromSlack({ slackUserId: "U0GIVER", email: "gil.giver@example.com", displayName: "Gil", realName: null, avatarUrl: null, title: null, isActive: true, isBot: false });
    const gil = s.store.people.find((p) => p.slackUserId === "U0GIVER")!;
    s.store.ledger.push({ id: "e1", kind: "adjust", personId: gil.id, amount: 5000, giverId: null, kudosId: null, redemptionId: null, reason: "Test", createdBy: "t", createdAt: new Date() });
    for (const role of ["member", "super_admin"] as const) {
      if (role === "super_admin") await s.store.setRole(gil.id, role);
      expect(await pointsReply(s.deps, "U0GIVER", "balance"), role).not.toMatch(DOLLARS);
      await handleEvent(s.deps, { type: "event_callback", event_id: `Ev-${role}`, event: { type: "app_home_opened", user: "U0GIVER", tab: "home" } });
      await s.flush();
      expect(JSON.stringify(s.slack.publishedHomes.at(-1)!.view), role).not.toMatch(DOLLARS);
    }
  });
});

describe("dollars only for a gift card when redeeming", () => {
  it("the Slack redeem list shows a dollar range only for an any-amount gift card, never another kind of reward", () => {
    const base = { description: "", brand: null, imageUrl: null, images: [], variants: [], denominations: [], stock: null, isPublished: true, isArchived: false, isExample: false, sortOrder: 0, questions: [], tremendousProductId: null } as unknown as Prize;
    const gift = { ...base, id: "g", name: "Any gift card", type: "gift_card", category: "gift_cards", pointCost: 0, amountMode: "any", amountMinCents: 500, amountMaxCents: 5000 } as Prize;
    // A custom reward that somehow says "any amount" is still points only.
    const custom = { ...base, id: "c", name: "Team lunch", type: "custom", category: "experiences", pointCost: 300, amountMode: "any", amountMinCents: 500, amountMaxCents: 5000 } as Prize;
    const json = JSON.stringify(redeemModal({ prizes: [gift, custom], available: 10_000, dollarsPerPoint: 0.1, approvalMode: "manual" }, null));
    const options = (JSON.parse(json) as { blocks: { element?: { options?: { text: { text: string }; value: string }[] } }[] }).blocks.flatMap((b) => b.element?.options ?? []);
    expect(options.find((o) => o.value === "g")!.text.text).toMatch(/\$5\.00–\$50\.00|\$5–\$50/);
    expect(options.find((o) => o.value === "c")!.text.text).not.toMatch(DOLLARS);
  });
});

describe("the web PointsField (Admin → Points → Give points first)", () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });
  const render = (props: Partial<Parameters<typeof PointsField>[0]>) =>
    act(() => root.render(createElement(PointsField, { name: "amount", label: "Points each", value: "", onChange: () => {}, presets: [0, 10, 25, 50], superAdmin: false, people: 3, dollarsPerPoint: 0.1, ...props })));

  it("everyone else: preset chips only (no number box), points only", () => {
    render({ value: "50" });
    expect([...container.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["+10", "+25", "+50"]);
    expect(container.querySelector('input[inputmode="numeric"]')).toBeNull();
    expect(container.querySelector<HTMLInputElement>('input[type="hidden"][name="amount"]')!.value).toBe("50");
    expect(container.querySelector('button[aria-pressed="true"]')!.textContent).toBe("+50");
    expect(container.textContent).toContain("3 people × 50 points = 150 points");
    expect(container.textContent).not.toMatch(DOLLARS);
  });

  it("a super admin: the number box too (inputMode numeric) and dollars in the caption", () => {
    render({ superAdmin: true, value: "500", people: 1 });
    expect(container.querySelector<HTMLInputElement>('input[name="amount"][inputmode="numeric"]')!.value).toBe("500");
    expect(container.textContent).toContain("500 points = $50.00 (10 points = $1).");
    render({ superAdmin: true, value: "500", people: 3 });
    expect(container.textContent).toContain("3 people × 500 points = 1,500 points = $150.00 (10 points = $1).");
  });

  it("the caption rules: dollars only with showDollars and a point value, never for taking points away", () => {
    expect(pointsFieldCaption({ amount: 50, people: 3, showDollars: false, dollarsPerPoint: 0.1 })).toBe("3 people × 50 points = 150 points");
    expect(pointsFieldCaption({ amount: 50, people: 1, showDollars: false, dollarsPerPoint: 0.1 })).toBeNull();
    expect(pointsFieldCaption({ amount: 50, people: 1, showDollars: true, dollarsPerPoint: 0 })).toBeNull();
    expect(pointsFieldCaption({ amount: -10, people: 2, showDollars: true, dollarsPerPoint: 0.1 })).toBe("2 people × 10 points = 20 points");
    expect(pointsFieldCaption({ amount: null, people: 2, showDollars: true, dollarsPerPoint: 0.1 })).toBeNull();
  });

  it("BulkPointsForm for anyone but a super admin: chips, points only; for a super admin a dollar caption beside the preview", () => {
    const people = [
      { id: "p1", name: "Ana", email: null, available: 10 },
      { id: "p2", name: "Ben", email: null, available: 10 },
    ];
    const action = async () => null;
    act(() => root.render(createElement(BulkPointsForm, { people, action, requestKey: "k", presets: [0, 10, 25], dollarsPerPoint: 0.1 })));
    act(() => [...container.querySelectorAll("button")].find((b) => b.textContent === "Select everyone")!.click());
    act(() => [...container.querySelectorAll("button")].find((b) => b.textContent === "+25")!.click());
    expect(container.textContent).toContain("Add 25 points to each of 2 people: 50 points in all.");
    expect(container.querySelector('input[name="amount"][inputmode="numeric"]')).toBeNull();
    expect(container.textContent).not.toMatch(DOLLARS);
    act(() => root.render(createElement(BulkPointsForm, { people, action, requestKey: "k", presets: [0, 10, 25], dollarsPerPoint: 0.1, superAdmin: true })));
    expect(container.textContent).toContain("2 people × 25 points = 50 points = $5.00 (10 points = $1).");
  });
});
