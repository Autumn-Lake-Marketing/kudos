import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { handleEvent, handleInteraction } from "@/lib/slack/handlers";
import { homeView, SHOUTOUT_POSTED_TEXT } from "@/lib/slack/home";
import { GIVE_ALL_ACTION_ID, GIVE_ALL_CALLBACK_ID, GIVE_KUDOS_ACTION_ID, HOME_HELP_ACTION_ID, KUDOS_MODAL_CALLBACK_ID } from "@/lib/slack/ids";
import { KUDOS_CHANNEL, setup } from "../slack/fixtures";

// Round 1 step 9: the Slack App Home (app_home_opened → views.publish) for members and admins,
// its buttons, and "Give Kudos to All".

type Home = { type: string; blocks: { type: string; text?: { text: string }; accessory?: { text?: { text: string }; url?: string; action_id?: string }; elements?: { action_id?: string; url?: string; text?: { text: string } }[] }[] };

let ctx: ReturnType<typeof setup>;
const opened = (userId: string, eventId = `Ev${Math.random().toString(36).slice(2)}`) =>
  handleEvent(ctx.deps, { type: "event_callback", event_id: eventId, event: { type: "app_home_opened", user: userId, tab: "home" } });
const lastHome = () => ctx.slack.publishedHomes.at(-1)!.view as unknown as Home;
const text = (home: Home) => JSON.stringify(home);
const buttons = (home: Home) => home.blocks.flatMap((b) => [...(b.elements ?? []), ...(b.accessory ? [b.accessory] : [])]).map((e) => e.text?.text).filter(Boolean);

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos-staging.example.com");
  ctx = setup();
  for (const [id, email] of [
    ["U0ALICE", "alice.adams@example.com"],
    ["U0CARA", PLACEHOLDER_OWNER_EMAILS[0]!],
  ] as const) {
    await ctx.store.upsertPersonFromSlack({ slackUserId: id, email, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false });
  }
  const alice = ctx.store.people.find((p) => p.slackUserId === "U0ALICE")!;
  ctx.store.ledger.push({ id: "e1", kind: "adjust", personId: alice.id, amount: 320, giverId: null, kudosId: null, redemptionId: null, reason: "Test", createdBy: "t", createdAt: new Date() });
});
afterEach(() => vi.unstubAllEnvs());

describe("App Home", () => {
  it("app_home_opened publishes a member's home: give buttons, points left and when they reset, earned, Redeem Reward, links; no admin parts", async () => {
    await opened("U0ALICE");
    await ctx.flush();
    expect(ctx.slack.publishedHomes[0]!.userId).toBe("U0ALICE");
    const home = lastHome();
    expect(home.type).toBe("home");
    // The celebrations build added the Celebrations section (every member).
    expect(buttons(home)).toEqual(["Give Kudos", "Give Kudos to All", "Redeem Reward", "Add my birthday", "Don't post my birthday", "Don't post my work anniversary", "Help"]);
    expect(text(home)).toMatch(/\*100 of 100\* points left to give this month \(resets on [A-Z][a-z]{2} \d+\)/);
    expect(text(home)).toContain("*320 points* earned to spend");
    expect(text(home)).toContain("https://kudos-staging.example.com/rewards");
    expect(text(home)).toContain("Your Kudos page");
    expect(text(home)).not.toMatch(/Add Custom Kudos|Open admin|\/admin/);
  });

  it("an admin also gets Add Custom Kudos and what's waiting, with Open admin", async () => {
    await opened("U0CARA");
    await ctx.flush();
    const home = lastHome();
    expect(buttons(home)).toEqual(["Give Kudos", "Give Kudos to All", "Add Custom Kudos", "Redeem Reward", "Add my birthday", "Don't post my birthday", "Don't post my work anniversary", "Help", "Open admin"]);
    expect(text(home)).toContain("https://kudos-staging.example.com/admin/recognition/kudos-types/new");
    expect(text(home)).toContain("0 requests waiting for approval · 0 gifts to order");
  });

  it("a repeated event publishes once; other tabs and guests get nothing or the outsider note", async () => {
    await opened("U0ALICE", "Ev1");
    await opened("U0ALICE", "Ev1");
    await handleEvent(ctx.deps, { type: "event_callback", event_id: "Ev2", event: { type: "app_home_opened", user: "U0ALICE", tab: "messages" } });
    await ctx.flush();
    expect(ctx.slack.publishedHomes).toHaveLength(1);
    expect(JSON.stringify(homeView({ member: false, pointsEnabled: true, allowance: null, available: 0, isAdmin: false }))).toContain("Kudos is for teammates");
  });

  it("points off: no points section and no rewards link (Phase 1 behaviour)", async () => {
    ctx.store.settings.pointsEnabled = false;
    await opened("U0ALICE");
    await ctx.flush();
    expect(buttons(lastHome())).toEqual(["Give Kudos", "Give Kudos to All", "Add my birthday", "Don't post my birthday", "Don't post my work anniversary", "Help"]);
    expect(text(lastHome())).not.toMatch(/points|rewards/i);
  });

  it("the buttons: Give Kudos opens the give form, Help opens the help, Give Kudos to All opens the shout-out form", async () => {
    const click = (action_id: string) => handleInteraction(ctx.deps, { type: "block_actions", user: { id: "U0ALICE" }, trigger_id: "t", view: { type: "home" }, actions: [{ action_id }] } as never);
    await click(GIVE_KUDOS_ACTION_ID);
    expect((ctx.slack.openedViews.at(-1)!.view as { callback_id: string }).callback_id).toBe(KUDOS_MODAL_CALLBACK_ID);
    await click(HOME_HELP_ACTION_ID);
    expect(JSON.stringify(ctx.slack.openedViews.at(-1)!.view)).toContain("/kudos-help");
    await click(GIVE_ALL_ACTION_ID);
    expect((ctx.slack.openedViews.at(-1)!.view as { callback_id: string }).callback_id).toBe(GIVE_ALL_CALLBACK_ID);
  });

  it("a shout-out Slack refuses gives its claim back, so trying again posts it", async () => {
    const submit = () =>
      handleInteraction(ctx.deps, { type: "view_submission", user: { id: "U0ALICE" }, view: { id: "V0FAIL", callback_id: GIVE_ALL_CALLBACK_ID, state: { values: { shoutout_message: { value: { value: "Go team" } } } } } } as never);
    ctx.slack.failPostsTo.add(KUDOS_CHANNEL);
    expect(await (await submit()).json()).toMatchObject({ response_action: "errors" });
    ctx.slack.failPostsTo.delete(KUDOS_CHANNEL);
    expect(JSON.stringify(await (await submit()).json())).toContain(SHOUTOUT_POSTED_TEXT);
    expect(ctx.slack.postsTo(KUDOS_CHANNEL)).toHaveLength(1);
  });

  it("Give Kudos to All posts one shout-out in the kudos channel, no points, once per form", async () => {
    const submit = (message: string, id = "V0ALL") =>
      handleInteraction(ctx.deps, { type: "view_submission", user: { id: "U0ALICE" }, view: { id, callback_id: GIVE_ALL_CALLBACK_ID, state: { values: { shoutout_message: { value: { value: message } } } } } } as never);
    expect(await (await submit("  ")).json()).toMatchObject({ response_action: "errors" });
    const ledger = ctx.store.ledger.length;
    expect(JSON.stringify(await (await submit("Great quarter, everyone! <!channel>")).json())).toContain(SHOUTOUT_POSTED_TEXT);
    await submit("Great quarter, everyone! <!channel>");
    const posts = ctx.slack.postsTo(KUDOS_CHANNEL);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.text).toContain("gave kudos to the whole team");
    // Escaped: a shout-out can't ping the channel.
    expect(JSON.stringify(posts[0]!.blocks)).toContain("&lt;!channel&gt;");
    expect(ctx.store.kudos).toHaveLength(0);
    expect(ctx.store.ledger.length).toBe(ledger);
  });
});
