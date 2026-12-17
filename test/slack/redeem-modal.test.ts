import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { Prize } from "@/lib/domain/types";
import { ensurePeople } from "@/lib/people/sync";
import { examplePrizes } from "@/lib/seed/fake-points";
import type { Block } from "@/lib/slack/client";
import { handleInteraction, handleSlashCommand } from "@/lib/slack/handlers";
import { REDEEM_CONFIRM_CALLBACK_ID, REDEEM_MODAL_CALLBACK_ID, REDEEM_OPEN_ACTION_ID } from "@/lib/slack/ids";
import { AMOUNT_BLOCK, ANSWER_BLOCK, PRIZE_BLOCK, PRIZE_SELECT } from "@/lib/slack/redeem";
import { OUTSIDER_POINTS_TEXT, POINTS_OFF_TEXT } from "@/lib/slack/shop";
import { commandParams, setup } from "./fixtures";

const SITE = "https://kudos.example.com";

async function world(balance = 1000) {
  const ctx = setup();
  ctx.store.prizes = examplePrizes().map((p) => ({ ...p, createdAt: new Date() }));
  // An any-amount gift card ($5–$100 at 10 points = $1) and a tee that asks for a size.
  const anyCard: Prize = {
    ...ctx.store.prizes.find((p) => p.type === "gift_card")!,
    id: "prize-any",
    name: "Any amount card",
    denominations: [],
    amountMode: "any",
    amountMinCents: 500,
    amountMaxCents: 10000,
    tremendousProductId: "FAKECOFFEE1",
    sortOrder: 0,
  };
  const tee: Prize = {
    ...ctx.store.prizes.find((p) => p.name === "Team lunch on us")!,
    id: "prize-tee",
    name: "Kudos tee",
    pointCost: 150,
    stock: 2,
    questions: [{ label: "Size", choices: ["S", "M", "L"], required: true }],
  };
  ctx.store.prizes.push(anyCard, tee);
  ctx.slack.users.push({ id: "U0OWNER", profile: { email: PLACEHOLDER_OWNER_EMAILS[0], display_name: "Owner" } });
  const people = await ensurePeople(ctx.deps, ["U0ALICE", "U0OWNER"]);
  const alice = people.get("U0ALICE")!;
  if (balance) await ctx.store.adjustPoints({ personId: alice.id, amount: balance, reason: "test balance", actor: "test" });
  return { ...ctx, alice, anyCard, tee };
}
type World = Awaited<ReturnType<typeof world>>;

let triggers = 0;
const clickRedeem = (w: World, value = "", actionId = REDEEM_OPEN_ACTION_ID) =>
  handleInteraction(w.deps, { type: "block_actions", user: { id: "U0ALICE" }, trigger_id: `trig-${(triggers += 1)}`, actions: [{ action_id: actionId, value }] });

const lastOpened = (w: World) => w.slack.openedViews.at(-1)!.view as { callback_id?: string; private_metadata?: string; blocks: Block[]; title: { text: string } };
const blockIds = (view: { blocks: Block[] }) => view.blocks.map((b) => b.block_id).filter(Boolean);

type Values = Record<string, Record<string, { selected_option?: { value: string } | null; value?: string | null }>>;
function state(prizeId: string, extra: Record<string, string> = {}): Values {
  const values: Values = { [PRIZE_BLOCK]: { [PRIZE_SELECT]: { selected_option: { value: prizeId } } } };
  for (const [block, value] of Object.entries(extra)) values[block] = { value: block.startsWith("redeem_answer") || block.startsWith("redeem_denomination") ? { selected_option: { value } } : { value } };
  return values;
}

async function submitReview(w: World, prizeId: string, extra: Record<string, string> = {}) {
  const res = await handleInteraction(w.deps, {
    type: "view_submission",
    user: { id: "U0ALICE" },
    view: { id: "V0REDEEM", callback_id: REDEEM_MODAL_CALLBACK_ID, private_metadata: JSON.stringify({ prizeId }), state: { values: state(prizeId, extra) } },
  });
  return (await res.json()) as { response_action: string; errors?: Record<string, string>; view?: { callback_id?: string; private_metadata: string; blocks: Block[]; title: { text: string } } };
}

async function place(w: World, confirm: { private_metadata: string }) {
  const res = await handleInteraction(w.deps, { type: "view_submission", user: { id: "U0ALICE" }, view: { id: "V0REDEEM", callback_id: REDEEM_CONFIRM_CALLBACK_ID, private_metadata: confirm.private_metadata } });
  return (await res.json()) as { response_action: string; view: { title: { text: string }; blocks: Block[] } };
}

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE));
afterEach(() => vi.unstubAllEnvs());

describe("opening the redeem modal", () => {
  it("/kudos-prizes lists prizes with Redeem buttons (things that ship aren't offered in Slack)", async () => {
    const w = await world();
    const reply = (await (await handleSlashCommand(w.deps, commandParams("/kudos-prizes", "", "U0ALICE"))).json()) as { text: string; blocks: Block[] };
    expect(reply.text).toContain("*You can redeem:*");
    const buttons = JSON.stringify(reply.blocks.find((b) => b.type === "actions"));
    expect(buttons).toContain(`"action_id":"${REDEEM_OPEN_ACTION_ID}"`);
    // The first prizes in the admins' order (Admin > Prizes), not cheapest first.
    expect(buttons).toContain("Redeem: Any amount card");
    expect(buttons).toContain("Redeem: Kudos tee");
    expect(buttons.indexOf("Redeem: Any amount card")).toBeLessThan(buttons.indexOf("Redeem: Kudos tee"));
    expect(buttons).not.toContain("Team T-shirt");
  });

  it("“Redeem a reward” opens the modal with what they can spend and every redeemable prize", async () => {
    const w = await world();
    expect((await clickRedeem(w)).status).toBe(200);
    const view = lastOpened(w);
    expect(view.callback_id).toBe(REDEEM_MODAL_CALLBACK_ID);
    expect(JSON.stringify(view.blocks)).toContain("You have *1,000 points* to spend.");
    const options = JSON.stringify(view.blocks.find((b) => b.block_id === PRIZE_BLOCK));
    expect(options).toContain("Any amount card · $5–$100");
    expect(options).toContain("Kudos tee · 150 points");
    expect(options).not.toContain("Team T-shirt");
    // Nothing picked yet: no fields.
    expect(blockIds(view)).toEqual([PRIZE_BLOCK]);
  });

  it("a prize's own Redeem button opens it picked, with its fields", async () => {
    const w = await world();
    await clickRedeem(w, w.anyCard.id, `${REDEEM_OPEN_ACTION_ID}:${w.anyCard.id}`);
    const view = lastOpened(w);
    expect(blockIds(view)).toEqual([PRIZE_BLOCK, AMOUNT_BLOCK(w.anyCard.id)]);
    // 1,000 points at $0.10 cover the whole card: the max is the card's own, prefilled.
    expect(JSON.stringify(view.blocks)).toContain("You can claim up to $100 (card range $5–$100).");
    const amount = view.blocks.find((b) => b.block_id === AMOUNT_BLOCK(w.anyCard.id)) as { element: { initial_value?: string } };
    expect(amount.element.initial_value).toBe("100");
  });

  it("Avi's case: 275 points at $0.10 on a $5–$500 card says up to $27.50 and prefills it", async () => {
    const w = await world(275);
    w.anyCard.amountMaxCents = 50000;
    await clickRedeem(w, w.anyCard.id, `${REDEEM_OPEN_ACTION_ID}:${w.anyCard.id}`);
    const view = lastOpened(w);
    const amount = view.blocks.find((b) => b.block_id === AMOUNT_BLOCK(w.anyCard.id)) as { hint: { text: string }; element: { initial_value?: string } };
    expect(amount.hint.text).toBe("You can claim up to $27.50 (card range $5–$500).");
    expect(amount.element.initial_value).toBe("27.50");
    // Typing $100 anyway: an inline error on the amount naming the max, not a generic failure.
    expect(await submitReview(w, w.anyCard.id, { [AMOUNT_BLOCK(w.anyCard.id)]: "100" })).toEqual({
      response_action: "errors",
      errors: { [AMOUNT_BLOCK(w.anyCard.id)]: "You can claim up to $27.50." },
    });
    // The max itself goes through to the confirm view.
    const ok = await submitReview(w, w.anyCard.id, { [AMOUNT_BLOCK(w.anyCard.id)]: "27.50" });
    expect(ok.view!.callback_id).toBe(REDEEM_CONFIRM_CALLBACK_ID);
    expect(JSON.stringify(ok.view!.blocks)).toContain("You'll spend *275 points*");
  });

  it("too few points for the card's minimum: no amount box, how many more they need, and Review refused on the reward", async () => {
    const w = await world(30);
    await clickRedeem(w, w.anyCard.id, `${REDEEM_OPEN_ACTION_ID}:${w.anyCard.id}`);
    const view = lastOpened(w);
    expect(blockIds(view)).toEqual([PRIZE_BLOCK]);
    expect(JSON.stringify(view.blocks)).toContain("You need 20 more points for this card.");
    expect(await submitReview(w, w.anyCard.id, { [AMOUNT_BLOCK(w.anyCard.id)]: "5" })).toEqual({
      response_action: "errors",
      errors: { [PRIZE_BLOCK]: "You need 20 more points for this card." },
    });
    expect(w.store.redemptions).toHaveLength(0);
  });

  it("“Redeem another reward” on a declined request's DM opens it too", async () => {
    const w = await world();
    const r = await w.store.requestRedemption({ personId: w.alice.id, prizeId: w.tee.id, denominationId: null, variantId: null, shipping: null, answers: [{ label: "Size", value: "M" }] });
    await w.store.actOnRedemption({ redemptionId: r.id, action: "decline", actor: PLACEHOLDER_OWNER_EMAILS[0]! });
    const { statusDm } = await import("@/lib/redemptions/notify");
    const dm = statusDm((await w.store.getRedemption(r.id))!, null);
    const button = (dm.blocks.find((b) => b.type === "actions")!.elements as { action_id: string; value: string }[])[0]!;
    await clickRedeem(w, button.value, button.action_id);
    expect(lastOpened(w).callback_id).toBe(REDEEM_MODAL_CALLBACK_ID);
  });

  it("an out-of-stock prize isn't offered", async () => {
    const w = await world();
    w.tee.stock = 0;
    await clickRedeem(w);
    expect(JSON.stringify(lastOpened(w).blocks)).not.toContain("Kudos tee");
  });

  it("points off, or a guest: a short notice instead of the form", async () => {
    const w = await world();
    w.store.settings.pointsEnabled = false;
    await clickRedeem(w);
    expect(JSON.stringify(lastOpened(w).blocks)).toContain(POINTS_OFF_TEXT.slice(0, 40));
    w.store.settings.pointsEnabled = true;
    w.store.people.find((p) => p.slackUserId === "U0ALICE")!.isGuest = true;
    await clickRedeem(w);
    expect(JSON.stringify(lastOpened(w).blocks)).toContain(OUTSIDER_POINTS_TEXT.slice(0, 40));
  });

  it("picking a prize redraws the modal with its fields (after Slack is answered)", async () => {
    const w = await world();
    const res = await handleInteraction(w.deps, {
      type: "block_actions",
      user: { id: "U0ALICE" },
      view: { id: "V0REDEEM", hash: "h1", callback_id: REDEEM_MODAL_CALLBACK_ID, private_metadata: "{}", state: { values: state(w.tee.id) } },
      actions: [{ action_id: PRIZE_SELECT, selected_option: { value: w.tee.id } }],
    });
    expect(res.status).toBe(200);
    expect(w.slack.updatedViews).toHaveLength(0);
    await w.flush();
    const update = w.slack.updatedViews.at(-1)!;
    expect(update).toMatchObject({ viewId: "V0REDEEM", hash: "h1" });
    expect(JSON.stringify(update.view)).toContain(ANSWER_BLOCK(w.tee.id, 0));
  });
});

describe("review and place", () => {
  it("shows problems next to the field: below the minimum, above the maximum, three decimals, not a number, too many points", async () => {
    const w = await world(200);
    for (const [amount, message] of [
      ["4", "Enter an amount from $5.00 to $100.00."],
      ["101", "Enter an amount from $5.00 to $100.00."],
      ["12.345", "Enter an amount in dollars and cents, like 25 or 12.50."],
      ["lots", "Enter an amount in dollars and cents, like 25 or 12.50."],
      ["50", "You can claim up to $20."],
    ] as const) {
      const res = await submitReview(w, w.anyCard.id, { [AMOUNT_BLOCK(w.anyCard.id)]: amount });
      expect(res, amount).toEqual({ response_action: "errors", errors: { [AMOUNT_BLOCK(w.anyCard.id)]: message } });
    }
    expect((await submitReview(w, w.tee.id)).errors).toEqual({ [ANSWER_BLOCK(w.tee.id, 0)]: "Answer “Size”." });
    // Another prize's answer in the state (Slack keeps typed values) doesn't count for this one.
    expect((await submitReview(w, w.tee.id, { [ANSWER_BLOCK(w.anyCard.id, 0)]: "M" })).errors).toEqual({ [ANSWER_BLOCK(w.tee.id, 0)]: "Answer “Size”." });
    expect(w.store.redemptions).toHaveLength(0);
  });

  it("a valid amount goes to a confirm view (“You'll spend N points, M left”); placing it makes the request and the DMs", async () => {
    const w = await world();
    const review = await submitReview(w, w.anyCard.id, { [AMOUNT_BLOCK(w.anyCard.id)]: "20" });
    expect(review.response_action).toBe("update");
    expect(review.view!.callback_id).toBe(REDEEM_CONFIRM_CALLBACK_ID);
    expect(JSON.stringify(review.view!.blocks)).toContain("You'll spend *200 points* on a $20 Any amount card, and have *800 points* left.");
    const placed = await place(w, review.view!);
    expect(placed.view.title.text).toBe("Request placed");
    const r = w.store.redemptions.at(-1)!;
    expect(r).toMatchObject({ personId: w.alice.id, prizeId: w.anyCard.id, points: 200, valueCents: 2000, status: "requested" });
    // DMs in the deferred work: "We got your request" (with Cancel) and the admins' DM.
    await w.flush();
    expect(w.slack.postsTo("U0ALICE")[0]!.text).toMatch(/We got your request/);
    expect(w.slack.postsTo("U0OWNER")[0]!.text).toMatch(/New prize request from <@U0ALICE>: Any amount card \(\$20\) for 200 points/);
  });

  it("in an automatic mode the confirm step doesn't promise a cancel", async () => {
    const w = await world();
    w.store.settings.redemptionApprovalMode = "auto_notify";
    const review = await submitReview(w, w.tee.id, { [ANSWER_BLOCK(w.tee.id, 0)]: "M" });
    const text = JSON.stringify(review.view!.blocks);
    expect(text).toContain("It's approved as soon as it's placed");
    expect(text).not.toContain("you can cancel it");
  });

  it("submitting the confirm view twice makes one request and one hold", async () => {
    const w = await world();
    const review = await submitReview(w, w.tee.id, { [ANSWER_BLOCK(w.tee.id, 0)]: "M" });
    const [a, b] = await Promise.all([place(w, review.view!), place(w, review.view!)]);
    expect(a.view.title.text).toBe("Request placed");
    expect(b.view.title.text).toBe("Request placed");
    expect(w.store.redemptions).toHaveLength(1);
    expect(w.store.redemptions[0]!.answers).toEqual([{ label: "Size", value: "M" }]);
    expect(w.store.ledger.filter((e) => e.kind === "hold")).toHaveLength(1);
    await w.flush();
    expect(w.slack.postsTo("U0OWNER")).toHaveLength(1);
  });

  it("the server prices it again when placing: a changed point value or stock is checked then", async () => {
    const w = await world();
    const review = await submitReview(w, w.tee.id, { [ANSWER_BLOCK(w.tee.id, 0)]: "S" });
    w.tee.stock = 0;
    const placed = await place(w, review.view!);
    expect(placed.view.title.text).toBe("Couldn't place it");
    expect(JSON.stringify(placed.view.blocks)).toContain("That prize is out of stock.");
    expect(w.store.redemptions).toHaveLength(0);
  });

  it("an out-of-date confirm view (no key) places nothing", async () => {
    const w = await world();
    const placed = await place(w, { private_metadata: JSON.stringify({ prizeId: w.tee.id }) });
    expect(JSON.stringify(placed.view.blocks)).toContain("This form is out of date");
    expect(w.store.redemptions).toHaveLength(0);
  });
});
