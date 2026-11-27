/**
 * `/kudos-prizes` failed in Slack with `invalid_command_response` for anyone who could afford a
 * prize: "Redeem a reward" was sent with `value: ""`, and Slack refuses the whole reply over one
 * empty string. These tests send a big, messy shop (30+ prizes, long names, emoji, `<>&`) through
 * every way the list and the redeem modal reach Slack, and check each payload with the shared
 * Block Kit guard.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import type { Prize, PrizeDenomination } from "@/lib/domain/types";
import { ensurePeople } from "@/lib/people/sync";
import { assertValidBlocks, blockKitProblems, BlockKitError, clip, guardBlockKit, repairBlocks } from "@/lib/slack/blockkit";
import type { Block } from "@/lib/slack/client";
import { handleInteraction, handleSlashCommand } from "@/lib/slack/handlers";
import { PRIZES_COMMAND, REDEEM_MODAL_CALLBACK_ID, REDEEM_OPEN_ACTION_ID } from "@/lib/slack/ids";
import { NOTHING_TO_REDEEM_TEXT, PRIZE_BLOCK, PRIZE_SELECT, redeemModal } from "@/lib/slack/redeem";
import { MemoryStore } from "@/lib/data/memory-store";
import { statusDm } from "@/lib/redemptions/notify";
import { buildFakeData } from "@/lib/seed/fake-data";
import { redeemButtons } from "@/lib/slack/shop";
import { commandParams, setup, slashParams } from "./fixtures";

const SITE = "https://kudos.example.com";
const LONG = (n: number) => `Deluxe 🎁 <Team> & "Friends" weekend getaway package ${"✨ extra ".repeat(20)}`.slice(0, n);

function base(id: string, i: number): Prize {
  return {
    id,
    type: "custom",
    category: "experiences",
    name: `Prize ${i}`,
    description: `Description <${i}> & more 🎉`,
    brand: null,
    pointCost: 10 + i,
    stock: null,
    isPublished: true,
    isArchived: false,
    isExample: false,
    sortOrder: i,
    denominations: [],
    variants: [],
    images: [],
    createdAt: new Date("2026-11-01T00:00:00Z"),
  };
}

const denom = (prizeId: string, n: number, cents: number, points: number): PrizeDenomination => ({
  id: `${prizeId}-d${n}`,
  prizeId,
  valueCents: cents,
  pointCost: points,
  isActive: true,
  sortOrder: n,
  tremendousProductId: "FAKEPRODUCT1",
});

/** `count` prizes: fixed and any-amount gift cards, custom prizes with questions, apparel that ships, donations. */
function bigShop(count: number): Prize[] {
  const prizes: Prize[] = [];
  for (let i = 0; i < count; i++) {
    const id = `prize-${i.toString().padStart(3, "0")}`;
    const p = base(id, i);
    const name = i % 3 === 0 ? `${LONG(120)}` : i % 3 === 1 ? `Café & <b>Snacks</b> 🍪 #${i}` : `Prize ${i}`;
    switch (i % 5) {
      case 0:
        prizes.push({ ...p, type: "gift_card", category: "gift_cards", name, pointCost: null, denominations: [denom(id, 0, 1000, 20 + i), denom(id, 1, 2500, 50 + i)] });
        break;
      case 1:
        prizes.push({ ...p, type: "gift_card", category: "gift_cards", name, pointCost: null, amountMode: "any", amountMinCents: 500, amountMaxCents: 10000, tremendousProductId: "FAKEPRODUCT2" });
        break;
      case 2:
        prizes.push({ ...p, name, questions: [{ label: "Size 👕", choices: ["S", "M", "L", LONG(60)], required: true }, { label: "Anything else? <optional> & notes", choices: [], required: false }] });
        break;
      case 3:
        prizes.push({ ...p, type: "apparel", category: "apparel", name, variants: [{ id: `${id}-v`, prizeId: id, size: "M", color: "Navy", stock: 5, isActive: true, sortOrder: 0 }] });
        break;
      default:
        prizes.push({ ...p, type: "donation", category: "give_back", name, brand: "Example Food Bank" });
    }
  }
  return prizes;
}

async function world(count = 36) {
  const ctx = setup();
  ctx.store.prizes = bigShop(count);
  ctx.slack.users.push(
    { id: "U0OWNER", profile: { email: ADMIN_EMAILS[0], display_name: "Owner" } },
    { id: "U0ADMIN", profile: { email: "ada.admin@example.com", display_name: "Ada" } },
  );
  const people = await ensurePeople(ctx.deps, ["U0ALICE", "U0OWNER", "U0ADMIN"]);
  await ctx.store.setRole(people.get("U0ADMIN")!.id, "admin");
  for (const id of ["U0ALICE", "U0OWNER", "U0ADMIN"]) {
    await ctx.store.adjustPoints({ personId: people.get(id)!.id, amount: 100_000, reason: "test balance", actor: "test" });
  }
  return ctx;
}

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE));
afterEach(() => vi.unstubAllEnvs());

/** Every string anywhere in a payload. */
function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => strings(v, out));
  return out;
}

describe.each([
  ["a member", "U0ALICE"],
  ["an admin", "U0ADMIN"],
  ["an owner", "U0OWNER"],
])("/kudos-prizes for %s with 30+ prizes they can afford", (_who, userId) => {
  it("answers with ephemeral JSON that is valid Block Kit (no empty strings, within every limit)", async () => {
    const w = await world();
    const res = await handleSlashCommand(w.deps, commandParams(PRIZES_COMMAND, "", userId));
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = (await res.json()) as { response_type: string; text: string; blocks?: Block[] };
    expect(body.response_type).toBe("ephemeral");
    expect(body.blocks?.length).toBeGreaterThan(0);
    expect(blockKitProblems(body, "message")).toEqual([]);
    assertValidBlocks(body, "message");
    expect(strings(body.blocks)).not.toContain("");
    // "Redeem a reward" is there, with no value at all (nothing picked).
    const actions = body.blocks!.find((b) => b.type === "actions") as { elements: { action_id: string; value?: string; text: { text: string } }[] };
    const any = actions.elements.find((e) => e.action_id === REDEEM_OPEN_ACTION_ID)!;
    expect(any.text.text).toBe("Redeem a reward");
    expect("value" in any).toBe(false);
    for (const e of actions.elements.filter((x) => x !== any)) expect(e.value).toMatch(/^prize-\d{3}$/);
  });

  it("is just as valid through response_url (`/kudos prizes`, and the slow path)", async () => {
    const w = await world();
    const res = await handleSlashCommand(w.deps, slashParams("prizes", userId));
    const body = (await res.json()) as { response_type: string; text: string; blocks?: Block[] };
    expect(body.response_type).toBe("ephemeral");
    assertValidBlocks(body, "message");

    // Too slow for Slack: the same reply goes through response_url (the fake client checks it too).
    const slow = { ...w.deps, replyBudgetMs: 20 };
    const list = w.store.listPrizes.bind(w.store);
    vi.spyOn(w.store, "listPrizes").mockImplementation(async (...args) => (await new Promise((r) => setTimeout(r, 60)), list(...args)));
    const late = await handleSlashCommand(slow, slashParams("prizes", userId));
    expect(((await late.json()) as { text: string }).text).toContain("Working on it");
    await w.flush();
    const sent = w.slack.responses.at(-1)!.message;
    expect(sent.blocks?.length).toBeGreaterThan(0);
    assertValidBlocks({ text: sent.text, blocks: sent.blocks }, "message");
  });

  it("stays fast (the synchronous path, well under Slack's 3 seconds)", async () => {
    const w = await world(60);
    const started = Date.now();
    await handleSlashCommand(w.deps, commandParams(PRIZES_COMMAND, "", userId));
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("the Redeem buttons", () => {
  it("open the modal: a prize's button preselects it, Redeem a reward picks nothing", async () => {
    const w = await world();
    const res = await handleSlashCommand(w.deps, commandParams(PRIZES_COMMAND, "", "U0ALICE"));
    const body = (await res.json()) as { blocks: Block[] };
    const actions = body.blocks.find((b) => b.type === "actions") as { elements: { action_id: string; value?: string }[] };
    let n = 0;
    for (const e of actions.elements) {
      await handleInteraction(w.deps, { type: "block_actions", user: { id: "U0ALICE" }, trigger_id: `t-${(n += 1)}`, actions: [{ action_id: e.action_id, ...(e.value ? { value: e.value } : {}) }] });
      const view = w.slack.openedViews.at(-1)!.view as { private_metadata: string; blocks: Block[] };
      assertValidBlocks(view, "modal");
      expect(JSON.parse(view.private_metadata).prizeId).toBe(e.value ?? null);
    }
    expect(w.slack.openedViews).toHaveLength(actions.elements.length);
  });

  it("Redeem another reward, clicked on a declined DM, opens the modal with nothing picked", async () => {
    const w = await world();
    const declined = MemoryStore.fromFakeData(buildFakeData()).redemptions.find((r) => r.status === "declined")!;
    const dm = statusDm(declined, null);
    const actions = dm.blocks.find((b) => b.block_id === "requester_actions") as { elements: { action_id: string; value?: string }[] };
    const button = actions.elements[0]!;
    await handleInteraction(w.deps, { type: "block_actions", user: { id: "U0ALICE" }, trigger_id: "t-another", actions: [button] });
    const view = w.slack.openedViews.at(-1)!.view as { private_metadata: string };
    assertValidBlocks(view, "modal");
    expect(JSON.parse(view.private_metadata).prizeId).toBeNull();
  });

  it("an old button with an empty value still opens the modal with nothing picked", async () => {
    const w = await world();
    await handleInteraction(w.deps, { type: "block_actions", user: { id: "U0ALICE" }, trigger_id: "t-old", actions: [{ action_id: REDEEM_OPEN_ACTION_ID, value: "" }] });
    expect(JSON.parse((w.slack.openedViews[0]!.view as { private_metadata: string }).private_metadata).prizeId).toBeNull();
  });

  it("long names with emoji are shortened without splitting an emoji", () => {
    const prizes = bigShop(4).map((p) => ({ ...p, name: `${"🎁".repeat(60)}` }));
    const [block] = redeemButtons(prizes) as [{ elements: { text: { text: string } }[] }];
    for (const e of block.elements) expect(e.text.text.length).toBeLessThanOrEqual(75);
    assertValidBlocks(redeemButtons(prizes), "message");
  });
});

describe("the redeem modal", () => {
  const ctx = (prizes: Prize[]) => ({ prizes, available: 5000, dollarsPerPoint: 0.1, approvalMode: "manual" as const });

  it("with 0 prizes: a short note and the shop link, no empty select", () => {
    const view = redeemModal(ctx([]), null) as { blocks: Block[]; submit?: unknown };
    assertValidBlocks(view, "modal");
    expect(JSON.stringify(view)).not.toContain("static_select");
    expect(view.submit).toBeUndefined();
    expect(JSON.stringify(view.blocks)).toContain(NOTHING_TO_REDEEM_TEXT);
    expect(JSON.stringify(view.blocks)).toContain(`${SITE}/prizes`);
  });

  it("opened from Slack with nothing redeemable (all of it ships) says so", async () => {
    const w = await world();
    w.store.prizes = w.store.prizes.filter((p) => p.type === "apparel");
    await handleInteraction(w.deps, { type: "block_actions", user: { id: "U0ALICE" }, trigger_id: "t-none", actions: [{ action_id: REDEEM_OPEN_ACTION_ID }] });
    const view = w.slack.openedViews[0]!.view;
    assertValidBlocks(view, "modal");
    expect(JSON.stringify(view)).toContain(NOTHING_TO_REDEEM_TEXT);
  });

  it("with 1 prize, and each kind of prize picked", () => {
    for (const p of bigShop(5).filter((x) => x.type !== "apparel")) {
      assertValidBlocks(redeemModal(ctx([p]), null), "modal");
      assertValidBlocks(redeemModal(ctx([p]), p.id), "modal");
    }
  });

  it("with 150 prizes: at most 100 options, and a preselected one past 100 is still offered", () => {
    const prizes = bigShop(150).filter((p) => p.type !== "apparel");
    expect(prizes.length).toBeGreaterThan(100);
    const view = redeemModal(ctx(prizes), null) as { blocks: Block[] };
    assertValidBlocks(view, "modal");
    const select = (view.blocks.find((b) => b.block_id === PRIZE_BLOCK) as { element: { options: unknown[] } }).element;
    expect(select.options).toHaveLength(100);

    // A prize that isn't among those 100 (with this many, gift cards make room for the rest).
    const offered = new Set((select.options as { value: string }[]).map((o) => o.value));
    const late = prizes.findLast((p) => !offered.has(p.id))!;
    expect(late).toBeDefined();
    const picked = redeemModal(ctx(prizes), late.id) as { blocks: Block[] };
    assertValidBlocks(picked, "modal");
    const el = (picked.blocks.find((b) => b.block_id === PRIZE_BLOCK) as { element: { options: { value: string }[]; initial_option: { value: string } } }).element;
    expect(el.options).toHaveLength(100);
    expect(el.initial_option.value).toBe(late.id);
    expect(el.options[0]!.value).toBe(late.id);
  });

  it("redrawn after a pick from Slack is valid too", async () => {
    const w = await world();
    for (const p of w.store.prizes.filter((x) => x.type !== "apparel").slice(0, 6)) {
      await handleInteraction(w.deps, {
        type: "block_actions",
        user: { id: "U0ALICE" },
        view: { id: "V0R", hash: "h", callback_id: REDEEM_MODAL_CALLBACK_ID, state: { values: { [PRIZE_BLOCK]: { [PRIZE_SELECT]: { selected_option: { value: p.id } } } } } },
        actions: [{ action_id: PRIZE_SELECT }],
      });
    }
    await w.flush();
    expect(w.slack.updatedViews.length).toBe(6);
    for (const u of w.slack.updatedViews) assertValidBlocks(u.view, "modal");
  });
});

describe("the Block Kit guard", () => {
  const msg = (blocks: Block[]) => ({ text: "hi", blocks });

  it("finds the original bug: an empty button value", () => {
    expect(blockKitProblems(msg([{ type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Go" }, action_id: "a", value: "" }] }]))).toEqual([
      "blocks[0].elements[0].value: empty",
    ]);
  });

  it("checks Slack's limits", () => {
    const button = (i: number) => ({ type: "button", text: { type: "plain_text", text: `B${i}` }, action_id: `a${i}` });
    const problems = blockKitProblems(
      msg([
        ...Array.from({ length: 51 }, () => ({ type: "divider" })),
        { type: "actions", elements: Array.from({ length: 26 }, (_, i) => button(i)) },
        { type: "section", block_id: "x", text: { type: "mrkdwn", text: "y".repeat(3001) } },
        { type: "section", block_id: "x", text: { type: "mrkdwn", text: "" } },
        { type: "actions", elements: [{ ...button(1), text: { type: "plain_text", text: "z".repeat(76) }, value: "v".repeat(2001) }, button(1)] },
        { type: "input", label: { type: "plain_text", text: "L" }, element: { type: "static_select", action_id: "s", options: [] } },
        { type: "input", block_id: "b".repeat(256), label: { type: "plain_text", text: "L" }, element: { type: "static_select", action_id: "s", options: [{ text: { type: "plain_text", text: "o".repeat(76) }, value: "" }] } },
      ]),
    );
    expect(problems).toEqual(
      expect.arrayContaining([
        "blocks: more than 50",
        "blocks[51].elements: more than 25",
        "blocks[52].text: text over 3000",
        "blocks[53].block_id: duplicate",
        "blocks[53].text: empty text",
        "blocks[54].elements[0].text: text over 75",
        "blocks[54].elements[0].value: over 2000",
        "blocks[54].elements[1].action_id: duplicate in block",
        "blocks[55].element.options: fewer than 1",
        "blocks[56].block_id: over 255",
        "blocks[56].element.options[0].text: text over 75",
      ]),
    );
  });

  it("checks modals: title and buttons up to 24, private_metadata up to 3000, 100 blocks, 100 options", () => {
    const opts = Array.from({ length: 101 }, (_, i) => ({ text: { type: "plain_text", text: `o${i}` }, value: `v${i}` }));
    const problems = blockKitProblems(
      {
        type: "modal",
        title: { type: "plain_text", text: "t".repeat(25) },
        submit: { type: "plain_text", text: "s".repeat(25) },
        close: { type: "plain_text", text: "Close" },
        private_metadata: "m".repeat(3001),
        blocks: [{ type: "input", label: { type: "plain_text", text: "L" }, element: { type: "static_select", action_id: "s", options: opts } }, ...Array.from({ length: 100 }, () => ({ type: "divider" }))],
      },
      "modal",
    );
    expect(problems).toEqual(expect.arrayContaining(["title: text over 24", "submit: text over 24", "private_metadata: over 3000", "blocks: more than 100", "blocks[0].element.options: more than 100"]));
  });

  it("catches half an emoji (a bad cut) and an empty message text", () => {
    expect(blockKitProblems({ text: "", blocks: [{ type: "section", text: { type: "mrkdwn", text: "ab🎁".slice(0, 3) } }] })).toEqual(["blocks[0].text.text: half an emoji", "text: empty"]);
    expect(clip("ab🎁", 3)).toBe("ab");
  });

  it("throws in tests; outside tests it logs paths only and sends a fixed copy", () => {
    const bad = msg([
      { type: "section", text: { type: "mrkdwn", text: "secret-ish text" } },
      { type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Go" }, action_id: "a", value: "" }] },
      { type: "input", label: { type: "plain_text", text: "L" }, element: { type: "static_select", action_id: "s", options: [] } },
    ]);
    expect(() => guardBlockKit(bad, "message", "test")).toThrow(BlockKitError);

    vi.stubEnv("NODE_ENV", "production");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fixed = guardBlockKit(bad, "message", "chat.postMessage");
    expect(blockKitProblems(fixed)).toEqual([]);
    expect(fixed.blocks).toHaveLength(2);
    expect("value" in ((fixed.blocks[1] as { elements: object[] }).elements[0]!)).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain("chat.postMessage");
    expect(String(warn.mock.calls[0]![0])).not.toContain("secret-ish");
    warn.mockRestore();
  });

  it("repairs long text by clipping and lists by cutting", () => {
    const { value, problems } = repairBlocks(
      { text: "hi", blocks: [{ type: "section", text: { type: "mrkdwn", text: `${"y".repeat(2999)}🎁` } }, ...Array.from({ length: 60 }, () => ({ type: "divider" }))] },
      "message",
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(blockKitProblems(value)).toEqual([]);
    expect((value.blocks as Block[]).length).toBe(50);
  });
});
