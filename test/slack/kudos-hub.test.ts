/**
 * `/kudos` on its own, by what the person can do (Avi, Dec 28, 2026): someone who can't give points
 * sees their points and the prizes they can redeem; someone who can gets a hub with their totals,
 * Give Kudos, Redeem prizes and My points. "Can give" is effectiveGiving(), never "is an admin".
 * The hub's buttons go through the signed interactions route.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KudosRole } from "@/lib/domain/types";
import { ensurePeople } from "@/lib/people/sync";
import { examplePrizes } from "@/lib/seed/fake-points";
import { handleSlashCommand, STILL_SENDING_TEXT } from "@/lib/slack/handlers";
import { PLAIN_KUDOS_HINT } from "@/lib/slack/hub";
import { GIVE_KUDOS_ACTION_ID, HUB_POINTS_ACTION_ID, HUB_PRIZES_ACTION_ID, KUDOS_MODAL_CALLBACK_ID, REDEEM_MODAL_CALLBACK_ID, REDEEM_OPEN_ACTION_ID } from "@/lib/slack/ids";
import { OUTSIDER_POINTS_TEXT, POINTS_OFF_TEXT } from "@/lib/slack/shop";
import { KUDOS_CHANNEL, setup, slashParams } from "./fixtures";
import { signedSlackRequest, TEST_SIGNING_SECRET } from "./signing";

const ctx = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import("./fixtures").setup> }));
vi.mock("@/lib/slack/deps", () => ({ getSlackDeps: () => ctx.current!.deps }));
const { POST: interactionsPOST } = await import("@/app/api/slack/interactions/route");

type World = ReturnType<typeof setup>;
interface Button {
  type: string;
  text: { text: string };
  action_id: string;
  value?: string;
  style?: string;
}
interface Reply {
  response_type: string;
  text: string;
  blocks?: { type: string; block_id?: string; text?: { text: string }; elements?: Button[] }[];
}

const RESPONSE_URL = "https://hooks.slack.com/actions/T0FAKE/1/fake";
const GIVING = /left to give|Unlimited points to give/;

/** Prizes in the shop, everyone in the directory; Alice has 250 points to spend. */
async function world(settings: Partial<World["store"]["settings"]> = {}): Promise<World> {
  const w = setup();
  Object.assign(w.store.settings, settings);
  w.store.prizes = examplePrizes().map((p) => ({ ...p, createdAt: new Date() }));
  const people = await ensurePeople(w.deps, ["U0GIVER", "U0ALICE", "U0BOB"]);
  await w.store.adjustPoints({ personId: people.get("U0ALICE")!.id, amount: 250, reason: "test balance", actor: "test" });
  ctx.current = w;
  return w;
}
const personId = (w: World, slackId: string) => w.store.people.find((p) => p.slackUserId === slackId)!.id;
const setRole = (w: World, role: KudosRole) => w.store.setRole(personId(w, "U0ALICE"), role);

const plain = async (w: World, user = "U0ALICE", text = "") => (await (await handleSlashCommand(w.deps, slashParams(text, user))).json()) as Reply;
const buttons = (reply: Pick<Reply, "blocks">) => (reply.blocks ?? []).filter((b) => b.type === "actions").flatMap((b) => b.elements!);
const labels = (reply: Pick<Reply, "blocks">) => buttons(reply).map((b) => b.text.text);

/** A signed button click on an ephemeral message, as Slack sends it. */
async function click(actionId: string, user = "U0ALICE", value?: string) {
  const payload = { type: "block_actions", user: { id: user }, trigger_id: "trigger-click", response_url: RESPONSE_URL, container: { type: "message", is_ephemeral: true }, actions: [{ action_id: actionId, ...(value ? { value } : {}) }] };
  const res = await interactionsPOST(signedSlackRequest("/api/slack/interactions", new URLSearchParams({ payload: JSON.stringify(payload) }).toString()));
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("");
  await ctx.current!.flush();
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos.example.com");
  vi.stubEnv("SLACK_SIGNING_SECRET", TEST_SIGNING_SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** The staff screen: points, prizes and Redeem buttons; nothing about giving points. */
function expectStaffScreen(reply: Reply) {
  expect(reply.response_type).toBe("ephemeral");
  const section = reply.blocks![0]!.text!.text;
  expect(section).toContain("*250 points* to spend");
  expect(section).toContain("*250 points* received all time");
  expect(section).toContain("*You can redeem:*\n• Pick the next team playlist · 50 points");
  expect(labels(reply)).toContain("Redeem: Pick the next team playlist");
  expect(labels(reply).at(-1)).toBe("Redeem a reward");
  expect(buttons(reply).every((b) => b.action_id.startsWith(REDEEM_OPEN_ACTION_ID))).toBe(true);
  expect(JSON.stringify(reply)).not.toMatch(GIVING);
  expect(JSON.stringify(reply)).not.toContain("+25");
  expect(JSON.stringify(reply.blocks!.at(-1))).toContain("Give kudos with `/kudos @teammate your message`");
}

function expectHub(reply: Reply, giving: RegExp) {
  expect(reply.response_type).toBe("ephemeral");
  const section = reply.blocks![0]!.text!.text;
  expect(section).toMatch(giving);
  expect(section).toContain("*250 points* to spend");
  expect(section).not.toContain("You can redeem");
  expect(buttons(reply).map((b) => [b.text.text, b.action_id, b.style])).toEqual([
    ["Give Kudos", GIVE_KUDOS_ACTION_ID, "primary"],
    ["Redeem prizes", HUB_PRIZES_ACTION_ID, undefined],
    ["My points", HUB_POINTS_ACTION_ID, undefined],
  ]);
  // The screen reader / notification text says the same.
  expect(reply.text).toBe(`${section}\n\n${PLAIN_KUDOS_HINT}`);
}

describe("who gets which screen", () => {
  it.each(["member", "rewards_manager"] as const)("admin-only giving: a %s gets their points, prizes and Redeem buttons", async (role) => {
    const w = await world({ givingMode: "admins_only" });
    await setRole(w, role);
    expectStaffScreen(await plain(w));
    expect(w.slack.openedViews).toHaveLength(0);
  });

  it.each(["member", "admin"] as const)("everyone can give, but this %s's own switch is off: the staff screen", async (role) => {
    const w = await world();
    await setRole(w, role);
    await w.store.savePersonGiving({ personId: personId(w, "U0ALICE"), canGive: false, allowance: null, resetPeriod: null });
    expectStaffScreen(await plain(w));
  });

  it("the company default is off: the staff screen, and the hub for someone switched on", async () => {
    const w = await world({ givingEnabledDefault: false });
    expectStaffScreen(await plain(w));
    await w.store.savePersonGiving({ personId: personId(w, "U0ALICE"), canGive: true, allowance: null, resetPeriod: null });
    expectHub(await plain(w), /\*100 of 100\* points left to give this month/);
  });

  it.each(["member", "rewards_manager", "admin"] as const)("everyone can give: a %s gets the hub", async (role) => {
    const w = await world();
    await setRole(w, role);
    expectHub(await plain(w), /\*100 of 100\* points left to give this month \(resets on \w+ 1\)/);
    expect(w.slack.openedViews).toHaveLength(0);
  });

  it.each(["everyone", "admins_only"] as const)("%s mode: an admin gets the hub with their allowance, a super admin with unlimited points", async (givingMode) => {
    const w = await world({ givingMode });
    await setRole(w, "admin");
    expectHub(await plain(w), /\*100 of 100\* points left to give/);
    await setRole(w, "super_admin");
    const reply = await plain(w);
    expectHub(reply, /• \*Unlimited points to give\*/);
    expect(JSON.stringify(reply)).not.toMatch(/ of \d+\* points left|\$/);
  });

  it("the hub's totals move with what was given and what's on hold", async () => {
    const w = await world();
    await handleSlashCommand(w.deps, slashParams("<@U0BOB> +25 thanks", "U0ALICE"));
    await w.flush();
    const prize = w.store.prizes.find((p) => p.name === "Pick the next team playlist")!;
    await w.store.requestRedemption({ personId: personId(w, "U0ALICE"), prizeId: prize.id, variantId: null, denominationId: null, shipping: null });
    const section = (await plain(w)).blocks![0]!.text!.text;
    expect(section).toContain("*75 of 100* points left to give");
    expect(section).toContain("*200 points* to spend (plus 50 on hold for requests in progress)");
  });

  it("only spaces after /kudos is still /kudos on its own", async () => {
    const w = await world();
    expectHub(await plain(w, "U0ALICE", "   "), GIVING);
  });

  it("nothing to redeem in Slack: the points and the closest prize, no buttons, still how to give", async () => {
    const w = await world({ givingMode: "admins_only" });
    const reply = await plain(w, "U0BOB");
    expect(reply.text).toContain("Nothing within reach yet.");
    expect(buttons(reply)).toEqual([]);
    expect(JSON.stringify(reply.blocks)).toContain("Give kudos with");
  });

  it("points off for the company: the Give Kudos form, as before", async () => {
    const w = await world({ pointsEnabled: false });
    for (const role of ["member", "super_admin"] as const) {
      await setRole(w, role);
      const res = await handleSlashCommand(w.deps, slashParams("", "U0ALICE"));
      expect(await res.text()).toBe("");
    }
    expect(w.slack.openedViews.map((v) => (v.view as { callback_id: string }).callback_id)).toEqual([KUDOS_MODAL_CALLBACK_ID, KUDOS_MODAL_CALLBACK_ID]);
  });

  it("a guest and someone from another organization get the outsider text; someone Slack doesn't know, not found", async () => {
    const w = await world();
    w.slack.users.push(
      { id: "U0GUEST", team_id: "T0KUDOS", is_restricted: true, profile: { email: "gail.guest@example.com", display_name: "Gail Guest" } },
      { id: "U0OTHER", team_id: "T0PARTNER", profile: { email: "partner.person@example.com", display_name: "Pat Partner" } },
    );
    for (const user of ["U0GUEST", "U0OTHER"]) expect(await plain(w, user)).toEqual({ response_type: "ephemeral", text: OUTSIDER_POINTS_TEXT });
    expect(await plain(w, "U0NOBODY")).toEqual({ response_type: "ephemeral", text: "We couldn't find your Slack profile. Please try again." });
    expect(w.store.people.some((p) => ["U0GUEST", "U0OTHER", "U0NOBODY"].includes(p.slackUserId!))).toBe(false);
    expect(w.slack.openedViews).toHaveLength(0);
  });

  it("too slow for Slack: a short answer now, the whole screen (buttons too) through response_url", async () => {
    const w = await world();
    const real = w.store.listLedger.bind(w.store);
    w.store.listLedger = async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      return real(...args);
    };
    const res = await handleSlashCommand({ ...w.deps, replyBudgetMs: 5 }, slashParams("", "U0ALICE"));
    expect(((await res.json()) as Reply).text).toBe(STILL_SENDING_TEXT);
    await w.flush();
    expect(w.slack.responses).toHaveLength(1);
    expect(labels(w.slack.responses[0]!.message as Reply)).toEqual(["Give Kudos", "Redeem prizes", "My points"]);
  });
});

describe("people who can't give points can still thank someone", () => {
  it("`/kudos @person message` goes without points (with the note when they tried), and @person alone opens the form", async () => {
    const w = await world({ givingMode: "admins_only" });
    expect((await plain(w, "U0ALICE", "<@U0BOB> thanks for the help")).text).toBe(`:tada: Kudos sent to <@U0BOB>! It's posted in <#${KUDOS_CHANNEL}>.`);
    expect((await plain(w, "U0ALICE", "<@U0BOB> +25 thanks again")).text).toContain("Only admins can give points right now, so it went without points.");
    await w.flush();
    expect(w.store.kudos).toHaveLength(2);
    expect(w.store.ledger.filter((e) => e.kind === "give")).toHaveLength(0);
    await handleSlashCommand(w.deps, slashParams("<@U0BOB>", "U0ALICE"));
    const view = JSON.stringify(w.slack.openedViews[0]!.view);
    expect(view).toContain('"initial_users":["U0BOB"]');
    expect(view).not.toContain('"block_id":"points"');
  });
});

describe("the hub's buttons, through the signed interactions route", () => {
  it("Give Kudos opens the give form with their points", async () => {
    const w = await world();
    const hub = await plain(w);
    await click(buttons(hub)[0]!.action_id);
    const { triggerId, view } = w.slack.openedViews[0]!;
    expect(triggerId).toBe("trigger-click");
    expect((view as { callback_id: string }).callback_id).toBe(KUDOS_MODAL_CALLBACK_ID);
    expect(JSON.stringify(view)).toContain("You have 100 of 100 points left to give");
    expect(w.slack.responses).toHaveLength(0);
  });

  it("Redeem prizes answers what `/kudos prizes` does, under the hub, and its Redeem button opens the redeem form", async () => {
    const w = await world();
    const hub = await plain(w);
    await click(buttons(hub)[1]!.action_id);
    const expected = await plain(w, "U0ALICE", "prizes");
    expect(w.slack.responses).toEqual([{ responseUrl: RESPONSE_URL, message: { text: expected.text, blocks: expected.blocks, response_type: "ephemeral", replace_original: false } }]);
    const redeem = buttons(w.slack.responses[0]!.message as Reply)[0]!;
    expect(redeem.text.text).toBe("Redeem: Pick the next team playlist");
    await click(redeem.action_id, "U0ALICE", redeem.value);
    expect((w.slack.openedViews.at(-1)!.view as { callback_id: string }).callback_id).toBe(REDEEM_MODAL_CALLBACK_ID);
    expect(JSON.stringify(w.slack.openedViews.at(-1)!.view)).toContain("Pick the next team playlist");
  });

  it("My points answers what `/kudos balance` does", async () => {
    const w = await world();
    await click(HUB_POINTS_ACTION_ID);
    const { text } = await plain(w, "U0ALICE", "balance");
    expect(w.slack.responses).toEqual([{ responseUrl: RESPONSE_URL, message: { text, response_type: "ephemeral", replace_original: false } }]);
  });

  it("every click reads the person again: giving switched off, points off, or someone who isn't a teammate", async () => {
    const w = await world();
    await plain(w);
    w.store.settings.givingMode = "admins_only";
    await click(GIVE_KUDOS_ACTION_ID);
    expect(JSON.stringify(w.slack.openedViews.at(-1)!.view)).not.toContain('"block_id":"points"');
    await click(HUB_POINTS_ACTION_ID);
    expect(w.slack.responses.at(-1)!.message.text).not.toMatch(GIVING);

    w.store.settings.pointsEnabled = false;
    await click(HUB_PRIZES_ACTION_ID);
    expect(w.slack.responses.at(-1)!.message).toEqual({ text: POINTS_OFF_TEXT, response_type: "ephemeral", replace_original: false });

    w.store.settings.pointsEnabled = true;
    w.slack.users.push({ id: "U0GUEST", team_id: "T0KUDOS", is_restricted: true, profile: { email: "gail.guest@example.com", display_name: "Gail Guest" } });
    for (const id of [HUB_PRIZES_ACTION_ID, HUB_POINTS_ACTION_ID]) {
      await click(id, "U0GUEST");
      expect(w.slack.responses.at(-1)!.message.text).toBe(OUTSIDER_POINTS_TEXT);
    }
  });

  it("Slack is answered before anything is read, and a failure says so instead of staying silent", async () => {
    const w = await world();
    vi.spyOn(console, "error").mockImplementation(() => {});
    w.store.getSettings = async () => {
      throw new Error("database down");
    };
    await click(HUB_PRIZES_ACTION_ID);
    expect(w.slack.responses.map((r) => r.message.text)).toEqual(["Sorry, something went wrong. Please try again."]);
  });
});
