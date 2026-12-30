import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KUDOS_MODAL_CALLBACK_ID } from "@/lib/slack/ids";
import { setup, slashParams } from "./fixtures";
import { signedSlackRequest, TEST_SIGNING_SECRET } from "./signing";

/**
 * POST /api/slack/options: Slack's Options Load URL for the Give kudos form's one points field.
 * Signed like every Slack request, only the points field's block_suggestion, the giver's role from
 * the store (never the payload), read-only.
 */

const ctx = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import("./fixtures").setup> }));
vi.mock("@/lib/slack/deps", () => ({ getSlackDeps: () => ctx.current!.deps }));

const { POST } = await import("@/app/api/slack/options/route");
const { handleSlashCommand } = await import("@/lib/slack/handlers");

type Options = { options: { text: { type: string; text: string }; value: string }[] };

function suggestion(over: Record<string, unknown> = {}, people: string[] | undefined = undefined) {
  const payload = {
    type: "block_suggestion",
    action_id: "value",
    block_id: "points",
    value: "",
    user: { id: "U0GIVER" },
    view: { callback_id: KUDOS_MODAL_CALLBACK_ID, state: { values: people ? { recipients: { value: { selected_users: people } } } : {} } },
    ...over,
  };
  return new URLSearchParams({ payload: JSON.stringify(payload) }).toString();
}
async function ask(body: string) {
  const res = await POST(signedSlackRequest("/api/slack/options", body));
  return { status: res.status, body: (await res.json()) as Options };
}
const labelsOf = (o: Options) => o.options.map((x) => x.text.text);

async function withGiver(role: "member" | "admin" | "super_admin") {
  const s = ctx.current!;
  // A plain kudos adds everyone involved to the directory.
  await handleSlashCommand(s.deps, slashParams("<@U0ALICE> <@U0BOB> warming up"));
  await s.flush();
  const gil = s.store.people.find((p) => p.slackUserId === "U0GIVER")!;
  if (role !== "member") await s.store.setRole(gil.id, role);
  return gil;
}

beforeEach(() => {
  vi.stubEnv("SLACK_SIGNING_SECRET", TEST_SIGNING_SECRET);
  ctx.current = setup();
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/slack/options", () => {
  it("a bad signature is 401 and reads nothing", async () => {
    const body = suggestion();
    const spy = vi.spyOn(ctx.current!.store, "getSettings");
    const res = await POST(signedSlackRequest("/api/slack/options", body, { secret: "wrong" }));
    expect(res.status).toBe(401);
    const tampered = await POST(signedSlackRequest("/api/slack/options", body, { tamperBody: suggestion({ value: "99999" }) }));
    expect(tampered.status).toBe(401);
    expect(spy).not.toHaveBeenCalled();
  });

  it("anything but the points field's block_suggestion gets no options", async () => {
    await withGiver("super_admin");
    for (const over of [{ type: "block_actions" }, { block_id: "card_type" }, { action_id: "other" }, { view: { callback_id: "redeem_modal" } }, { user: {} }]) {
      expect((await ask(suggestion(over))).body, JSON.stringify(over)).toEqual({ options: [] });
    }
    const res = await POST(signedSlackRequest("/api/slack/options", "payload=not-json"));
    expect(res.status).toBe(400);
  });

  it("a member: presets they can afford, points only; typing never adds an amount", async () => {
    await withGiver("member");
    expect(labelsOf((await ask(suggestion())).body)).toEqual(["No points", "+10 points", "+25 points", "+50 points"]);
    expect(labelsOf((await ask(suggestion({ value: "5" }))).body)).toEqual(["+50 points"]);
    expect(labelsOf((await ask(suggestion({ value: "5000" }))).body)).toEqual(["No points", "+10 points", "+25 points", "+50 points"]);
    // Three people picked: only what they can give each.
    expect(labelsOf((await ask(suggestion({}, ["U0ALICE", "U0BOB", "U0CARA"]))).body)).toEqual(["No points", "+10 points", "+25 points"]);
    expect(JSON.stringify((await ask(suggestion({ value: "37" }))).body)).not.toContain("$");
  });

  it("a regular admin: the same as a member (presets, no dollars), even with a point value set", async () => {
    await withGiver("admin");
    ctx.current!.store.settings.dollarsPerPoint = 0.1;
    for (const value of ["", "5", "37", "5000"]) {
      const body = (await ask(suggestion({ value }))).body;
      expect(JSON.stringify(body), value).not.toContain("$");
      for (const o of body.options) expect(["0", "10", "25", "50"]).toContain(o.value);
    }
  });

  it("a super admin (their role from the store): the typed amount first, with dollars", async () => {
    await withGiver("super_admin");
    ctx.current!.store.settings.dollarsPerPoint = 0.1;
    const { status, body } = await ask(suggestion({ value: "5,000" }));
    expect(status).toBe(200);
    expect(body).toEqual({ options: [{ text: { type: "plain_text", text: "5,000 points ($500.00)", emoji: true }, value: "5000" }] });
    expect(labelsOf((await ask(suggestion({ value: "500000" }))).body)).toEqual(["100,000 points ($10,000.00): the most for each person"]);
    // No point value set: no dollars.
    ctx.current!.store.settings.dollarsPerPoint = 0;
    expect(labelsOf((await ask(suggestion({ value: "5000" }))).body)).toEqual(["5,000 points"]);
  });

  it("a super admin demoted meanwhile gets a member's options (the payload can't say who is a super admin)", async () => {
    const gil = await withGiver("super_admin");
    await ctx.current!.store.setRole(gil.id, "member");
    expect(labelsOf((await ask(suggestion({ value: "5000", user: { id: "U0GIVER" }, is_super_admin: true }))).body)).not.toContain("5,000 points ($500.00)");
  });

  it("giving off, points off, or someone not in the directory: No points only", async () => {
    const gil = await withGiver("member");
    await ctx.current!.store.savePersonGiving({ personId: gil.id, canGive: false, allowance: null, resetPeriod: null });
    expect(labelsOf((await ask(suggestion())).body)).toEqual(["No points"]);
    await ctx.current!.store.savePersonGiving({ personId: gil.id, canGive: true, allowance: null, resetPeriod: null });
    ctx.current!.store.settings.pointsEnabled = false;
    expect(labelsOf((await ask(suggestion())).body)).toEqual(["No points"]);
    ctx.current!.store.settings.pointsEnabled = true;
    expect(labelsOf((await ask(suggestion({ user: { id: "U0NOBODY" } }))).body)).toEqual(["No points"]);
  });

  it("writes nothing and logs nothing typed", async () => {
    await withGiver("super_admin");
    const store = ctx.current!.store;
    const before = JSON.stringify({ people: store.people, ledger: store.ledger, kudos: store.kudos, giving: [...store.giving.entries()] });
    const log = vi.spyOn(console, "log");
    const error = vi.spyOn(console, "error");
    await ask(suggestion({ value: "424242" }));
    expect(JSON.stringify({ people: store.people, ledger: store.ledger, kudos: store.kudos, giving: [...store.giving.entries()] })).toBe(before);
    expect(JSON.stringify([...log.mock.calls, ...error.mock.calls])).not.toContain("424242");
  });

  it("a store failure answers No points (the field never breaks the form) and logs only the error's name", async () => {
    await withGiver("member");
    ctx.current!.store.getSettings = async () => {
      throw new Error("database down 777");
    };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(labelsOf((await ask(suggestion({ value: "777" }))).body)).toEqual(["No points"]);
    expect(JSON.stringify(error.mock.calls)).not.toContain("777");
  });
});
