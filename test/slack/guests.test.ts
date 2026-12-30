import { afterEach, describe, expect, it, vi } from "vitest";
import { giveKudos } from "@/lib/kudos/give";
import { syncSlackUsers } from "@/lib/people/sync";
import { handleEvent, handleSlashCommand } from "@/lib/slack/handlers";
import type { SlackUser } from "@/lib/slack/client";
import { setup, slashParams } from "./fixtures";

/** Fictional Slack people who aren't full members of this workspace. */
const GUEST: SlackUser = { id: "U0GUEST", team_id: "T0KUDOS", is_restricted: true, profile: { email: "guest.one@example.com", display_name: "Gail Guest" } };
const SINGLE: SlackUser = { id: "U0SINGLE", team_id: "T0KUDOS", is_ultra_restricted: true, profile: { email: "single.channel@example.com", display_name: "Sam Single" } };
const EXTERNAL: SlackUser = { id: "U0OTHER", team_id: "T0PARTNER", profile: { email: "partner.person@example.com", display_name: "Pat Partner" } };

function withOutsiders() {
  const env = setup();
  env.slack.users.push(GUEST, SINGLE, EXTERNAL);
  return env;
}

const draft = (recipientSlackIds: string[], giverSlackId = "U0GIVER") => ({
  giverSlackId,
  recipientSlackIds,
  templateId: null,
  message: "thanks for the help!",
  source: "modal" as const,
  contextPermalink: null,
});

afterEach(() => vi.unstubAllEnvs());

describe("F7: Slack guests and other organizations aren't teammates", () => {
  it("a full sync doesn't add guests (multi- or single-channel) or people from another workspace", async () => {
    const { deps, store } = withOutsiders();
    const summary = await syncSlackUsers(deps);
    expect(summary.skippedGuests).toBe(3);
    for (const id of ["U0GUEST", "U0SINGLE", "U0OTHER"]) expect(store.people.find((p) => p.slackUserId === id), id).toBeUndefined();
    expect(store.people.find((p) => p.slackUserId === "U0ALICE")).toMatchObject({ isActive: true, isGuest: false, slackTeamId: null });
  });

  it("someone already in the directory who becomes a guest is deactivated, not removed", async () => {
    const { deps, store, slack } = withOutsiders();
    await giveKudos(deps, draft(["U0ALICE"]));
    const alice = slack.users.find((u) => u.id === "U0ALICE")!;
    alice.is_restricted = true;
    await syncSlackUsers(deps);
    expect(store.people.find((p) => p.slackUserId === "U0ALICE")).toMatchObject({ isActive: false, isGuest: true });
  });

  it.each([
    ["a guest", "U0GUEST", "Gail Guest is a guest in this workspace, so they can't receive kudos. Pick a teammate instead."],
    ["a single-channel guest", "U0SINGLE", "Sam Single is a guest in this workspace, so they can't receive kudos. Pick a teammate instead."],
    ["someone from another organization", "U0OTHER", "Pat Partner is from another organization, so they can't receive kudos here. Pick a teammate instead."],
  ])("kudos to %s are refused with a clear message, and nothing is saved", async (_label, id, message) => {
    const { deps, store, slack } = withOutsiders();
    expect(await giveKudos(deps, draft([id]))).toEqual({ ok: false, field: "recipients", error: message });
    expect(store.kudos).toHaveLength(0);
    expect(store.people.find((p) => p.slackUserId === id)).toBeUndefined();
    expect(slack.posted).toHaveLength(0);
  });

  it("a guest can't give kudos either (slash command answers in an ephemeral message)", async () => {
    const { deps, store } = withOutsiders();
    const reply = (await (await handleSlashCommand(deps, slashParams("<@U0ALICE> thanks!", "U0GUEST"))).json()) as { response_type: string; text: string };
    expect(reply).toEqual({ response_type: "ephemeral", text: "Kudos are for teammates in this workspace, so guests and people from other organizations can't send them here." });
    expect(store.kudos).toHaveLength(0);
  });

  it("a team_join for a guest adds no one", async () => {
    const { deps, store, flush } = withOutsiders();
    await handleEvent(deps, { type: "event_callback", event_id: "Ev0GUEST", event: { type: "team_join", user: GUEST } });
    await flush();
    expect(store.people.find((p) => p.slackUserId === "U0GUEST")).toBeUndefined();
  });

  it("KUDOS_SLACK_TEAM_ID picks the workspace instead of auth.test", async () => {
    vi.stubEnv("KUDOS_SLACK_TEAM_ID", "T0PARTNER");
    const { deps, slack } = withOutsiders();
    slack.users.find((u) => u.id === "U0ALICE")!.team_id = "T0KUDOS";
    expect(await giveKudos(deps, draft(["U0OTHER"]))).toMatchObject({ ok: true });
    expect(await giveKudos(deps, draft(["U0ALICE"]))).toMatchObject({ ok: false, error: expect.stringMatching(/from another organization/) });
  });

  it("people with no team in their profile are still teammates (older fixtures, single-workspace apps)", async () => {
    const { deps } = setup();
    expect(await giveKudos(deps, draft(["U0ALICE"]))).toMatchObject({ ok: true });
  });
});

describe("F7: guests get a clear answer everywhere in Slack (review round 1)", () => {
  it("/kudos balance and /kudos prizes say why instead of failing", async () => {
    const { deps } = withOutsiders();
    for (const text of ["balance", "prizes"]) {
      const reply = (await (await handleSlashCommand(deps, slashParams(text, "U0GUEST"))).json()) as { text: string };
      expect(reply.text).toBe("Points and prizes are for teammates in this workspace, so guests and people from other organizations don't have a balance here.");
    }
  });

  it("the /kudos form opens without a points picker for a guest (and never looks up an empty id)", async () => {
    const { deps, store, slack } = withOutsiders();
    const giving = vi.spyOn(store, "getPersonGiving");
    await handleSlashCommand(deps, slashParams("<@U0ALICE>", "U0OTHER"));
    const blocks = (slack.openedViews[0]!.view as { blocks: { block_id?: string }[] }).blocks;
    expect(blocks.some((b) => b.block_id === "points")).toBe(false);
    expect(giving).not.toHaveBeenCalledWith("");
  });

  it("someone from another organization is saved as a guest when they're already in the directory", async () => {
    const { deps, store } = withOutsiders();
    store.people.push({ id: "p-partner", slackUserId: "U0OTHER", email: "partner.person@example.com", displayName: "Pat Partner", realName: null, avatarUrl: null, title: null, isActive: true, isBot: false });
    await syncSlackUsers(deps);
    expect(store.people.find((p) => p.id === "p-partner")).toMatchObject({ isActive: false, isGuest: true, slackTeamId: "T0PARTNER" });
  });

  it("if the workspace can't be checked (auth.test fails), nobody new is let in", async () => {
    const { deps, store, slack } = withOutsiders();
    vi.spyOn(console, "error").mockImplementation(() => {});
    slack.getTeamId = async () => {
      throw new Error("Slack auth.test failed: ratelimited");
    };
    expect(await giveKudos(deps, draft(["U0OTHER"]))).toMatchObject({ ok: false, field: "recipients" });
    expect(store.people.find((p) => p.slackUserId === "U0OTHER")).toBeUndefined();
    // The form still opens (without a points picker) instead of failing.
    await handleSlashCommand(deps, slashParams("<@U0ALICE>"));
    expect(slack.openedViews).toHaveLength(1);
  });

  it("an event for someone already here is still saved when auth.test fails (a new guest is deactivated at once)", async () => {
    const { deps, store, slack, flush } = withOutsiders();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await giveKudos(deps, draft(["U0ALICE"]));
    slack.getTeamId = async () => {
      throw new Error("Slack auth.test failed: ratelimited");
    };
    const alice = { ...slack.users.find((u) => u.id === "U0ALICE")!, is_restricted: true };
    await handleEvent(deps, { type: "event_callback", event_id: "Ev0DEMOTE", event: { type: "user_change", user: alice } });
    await handleEvent(deps, { type: "event_callback", event_id: "Ev0NEWBIE", event: { type: "team_join", user: EXTERNAL } });
    await flush();
    expect(store.people.find((p) => p.slackUserId === "U0ALICE")).toMatchObject({ isActive: false, isGuest: true });
    expect(store.people.find((p) => p.slackUserId === "U0OTHER")).toBeUndefined();
  });
});

describe("F7 (review round 3): while the workspace can't be checked, only demotions are saved", () => {
  it("an excluded person from another organization is never reactivated by a user_change", async () => {
    const { deps, store, slack, flush } = withOutsiders();
    vi.spyOn(console, "error").mockImplementation(() => {});
    store.people.push({ id: "p-partner", slackUserId: "U0OTHER", email: "partner.person@example.com", displayName: "Pat Partner", realName: null, avatarUrl: null, title: null, isActive: true, isBot: false });
    await syncSlackUsers(deps);
    expect(store.people.find((p) => p.id === "p-partner")).toMatchObject({ isActive: false, isGuest: true });
    slack.getTeamId = async () => {
      throw new Error("Slack auth.test failed: ratelimited");
    };
    await handleEvent(deps, { type: "event_callback", event_id: "Ev0REACT", event: { type: "user_change", user: EXTERNAL } });
    await flush();
    expect(store.people.find((p) => p.id === "p-partner")).toMatchObject({ isActive: false, isGuest: true });
  });

  it("known teammates can still send kudos while auth.test fails", async () => {
    const { deps, slack } = withOutsiders();
    vi.spyOn(console, "error").mockImplementation(() => {});
    slack.users.find((u) => u.id === "U0ALICE")!.team_id = "T0KUDOS";
    expect(await giveKudos(deps, draft(["U0ALICE"]))).toMatchObject({ ok: true });
    slack.getTeamId = async () => {
      throw new Error("Slack auth.test failed: ratelimited");
    };
    expect(await giveKudos(deps, draft(["U0ALICE"]))).toMatchObject({ ok: true });
  });
});
