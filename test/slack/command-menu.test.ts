/**
 * `/kudos` is the only command the manifest registers, with `balance`, `prizes` and `help` after it.
 * A Slack app whose manifest hasn't been saved again still sends `/kudos-balance`, `/kudos-prizes`
 * and `/kudos-help`: they answer exactly like the subcommands. `/kudos` on its own: kudos-hub.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensurePeople } from "@/lib/people/sync";
import { examplePrizes } from "@/lib/seed/fake-points";
import { handleSlashCommand, UNKNOWN_COMMAND_TEXT } from "@/lib/slack/handlers";
import { BALANCE_COMMAND, HELP_COMMAND, PRIZES_COMMAND, SLASH_COMMAND } from "@/lib/slack/ids";
import { commandParams, KUDOS_CHANNEL, setup, slashParams } from "./fixtures";
import { signedSlackRequest, TEST_SIGNING_SECRET } from "./signing";

const ctx = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import("./fixtures").setup> }));
vi.mock("@/lib/slack/deps", () => ({ getSlackDeps: () => ctx.current!.deps }));
const { POST: commandsPOST } = await import("@/app/api/slack/commands/route");

type Ephemeral = { response_type: string; text: string };
type Deps = ReturnType<typeof setup>["deps"];

const SITE = "https://kudos.example.com";

const answer = async (deps: Deps, params: URLSearchParams) => {
  const res = await handleSlashCommand(deps, params);
  return (await res.json()) as Ephemeral;
};

/** A shop with prizes, everyone in the directory and 250 points for Alice to spend. */
async function shop() {
  const s = setup();
  s.store.prizes = examplePrizes().map((p) => ({ ...p, createdAt: new Date() }));
  const people = await ensurePeople(s.deps, ["U0GIVER", "U0ALICE", "U0BOB"]);
  await s.store.adjustPoints({ personId: people.get("U0ALICE")!.id, amount: 250, reason: "test balance", actor: "test" });
  return s;
}

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE));
afterEach(() => vi.unstubAllEnvs());

describe("the subcommands, and an older manifest's commands", () => {
  it("/kudos-balance answers exactly what `/kudos balance` does", async () => {
    const { deps } = await shop();
    const reply = await answer(deps, commandParams(BALANCE_COMMAND, "", "U0ALICE"));
    expect(reply.response_type).toBe("ephemeral");
    expect(reply.text).toContain("*Your points* :gem:");
    expect(reply.text).toContain("*250 points* to spend");
    expect(reply.text).not.toContain("You can redeem");
    expect(reply).toEqual(await answer(deps, slashParams("balance", "U0ALICE")));
  });

  it("/kudos-prizes answers exactly what `/kudos prizes` does", async () => {
    const { deps } = await shop();
    const reply = await answer(deps, commandParams(PRIZES_COMMAND, "", "U0ALICE"));
    expect(reply.text).toContain("*You can redeem:*\n• Pick the next team playlist · 50 points");
    expect(reply.text).toContain(`<${SITE}/prizes|Open the prize shop>`);
    expect(reply).toEqual(await answer(deps, slashParams("prizes", "U0ALICE")));
  });

  it("/kudos-help answers exactly what `/kudos help` does", async () => {
    const { deps } = await shop();
    const reply = await answer(deps, commandParams(HELP_COMMAND));
    expect(reply.response_type).toBe("ephemeral");
    expect(reply.text).toContain("*Give kudos*");
    expect(reply).toEqual(await answer(deps, slashParams("help")));
    expect(reply).toEqual(await answer(deps, slashParams("?")));
  });

  it("text after a single-purpose command is ignored: it never sends kudos or opens the form", async () => {
    const { deps, store, slack, flush } = await shop();
    const balance = await answer(deps, commandParams(BALANCE_COMMAND, "<@U0BOB> +25 thanks", "U0ALICE"));
    expect(balance.text).toContain("*250 points* to spend");
    expect((await answer(deps, commandParams(PRIZES_COMMAND, "<@U0BOB> thanks"))).text).toContain("*Your points* :gem:");
    expect((await answer(deps, commandParams(HELP_COMMAND, "<@U0BOB> thanks"))).text).toContain("*Give kudos*");
    expect((await answer(deps, commandParams(HELP_COMMAND, "balance"))).text).toContain("*Give kudos*");
    await flush();
    expect(store.kudos).toHaveLength(0);
    expect(slack.openedViews).toHaveLength(0);
    expect(slack.posted).toHaveLength(0);
  });

  it("/kudos with text is unchanged: kudos with a message, the form for a person with no message, and the subcommands", async () => {
    const { deps, store, slack, flush } = await shop();
    expect((await answer(deps, slashParams("<@U0BOB> thanks for the review"))).text).toMatch(/^:tada: Kudos sent to <@U0BOB>!/);
    await flush();
    expect(store.kudos).toHaveLength(1);
    expect(slack.postsTo(KUDOS_CHANNEL)).toHaveLength(1);

    const form = await handleSlashCommand(deps, slashParams("<@U0BOB>"));
    expect(form.status).toBe(200);
    expect(await form.text()).toBe("");
    expect(slack.openedViews).toHaveLength(1);
    expect(JSON.stringify(slack.openedViews[0]!.view)).toContain('"initial_users":["U0BOB"]');

    expect((await answer(deps, slashParams("balance", "U0ALICE"))).text).toContain("*250 points* to spend");
    expect((await answer(deps, slashParams("prizes", "U0ALICE"))).text).toContain("*You can redeem:*");
    expect((await answer(deps, slashParams("help"))).text).toContain("*Give kudos*");
    expect((await answer(deps, slashParams("HELP"))).text).toContain("*Give kudos*");
  });

  it("the command name is matched without regard to case or stray spaces", async () => {
    const { deps } = await shop();
    expect((await answer(deps, commandParams(" /KUDOS-BALANCE ", "", "U0ALICE"))).text).toContain("*250 points* to spend");
  });
});

describe("copy says /kudos balance, never the old command names", () => {
  it("a recipient's points DM says to type /kudos balance", async () => {
    const { deps, slack, flush } = await shop();
    await answer(deps, slashParams("<@U0BOB> +25 thanks for the review"));
    await flush();
    const dm = JSON.stringify(slack.postsTo("U0BOB")[0]!.blocks);
    expect(dm).toContain("+25 points* added to your balance");
    expect(dm).toContain("or type `/kudos balance`.");
    expect(dm).not.toContain("/kudos-");
  });
});

describe("a command Kudos doesn't know", () => {
  it.each(["/kudos-shop", "/kudo", "/thanks", "kudos-help", ""])("%j gets a friendly pointer to /kudos help and nothing else happens", async (command) => {
    const { deps, store, slack, flush } = setup();
    const reads = vi.spyOn(store, "getSettings");
    const reply = await answer(deps, slashParams("<@U0ALICE> +25 thanks", "U0GIVER", undefined, command));
    expect(reply).toEqual({ response_type: "ephemeral", text: UNKNOWN_COMMAND_TEXT });
    expect(UNKNOWN_COMMAND_TEXT).toContain("`/kudos help`");
    await flush();
    expect(reads).not.toHaveBeenCalled();
    expect(store.kudos).toHaveLength(0);
    expect(slack.openedViews).toHaveLength(0);
    expect(slack.posted).toHaveLength(0);
    expect(slack.responses).toHaveLength(0);
  });

  it("a request with no command at all is treated the same way", async () => {
    const { deps, store } = setup();
    const params = slashParams("<@U0ALICE> thanks");
    params.delete("command");
    expect((await answer(deps, params)).text).toBe(UNKNOWN_COMMAND_TEXT);
    expect(store.kudos).toHaveLength(0);
  });
});

describe("through the signed route", () => {
  beforeEach(() => {
    vi.stubEnv("SLACK_SIGNING_SECRET", TEST_SIGNING_SECRET);
    ctx.current = setup();
  });

  it.each([
    [BALANCE_COMMAND, "*Your points* :gem:"],
    [PRIZES_COMMAND, "*Your points* :gem:"],
    [HELP_COMMAND, "*Give kudos*"],
  ])("a signed %s request is answered", async (command, expected) => {
    const res = await commandsPOST(signedSlackRequest("/api/slack/commands", commandParams(command).toString()));
    expect(res.status).toBe(200);
    expect(((await res.json()) as Ephemeral).text).toContain(expected);
  });

  it("a signed unknown command gets the pointer to /kudos help", async () => {
    const res = await commandsPOST(signedSlackRequest("/api/slack/commands", commandParams("/kudos-nope").toString()));
    expect(((await res.json()) as Ephemeral).text).toBe(UNKNOWN_COMMAND_TEXT);
  });

  it("a tampered request is still refused for every command (one renamed into /kudos sends nothing)", async () => {
    for (const command of [BALANCE_COMMAND, PRIZES_COMMAND, HELP_COMMAND]) {
      const body = commandParams(command, "<@U0ALICE> thanks").toString();
      const tampered = body.replace(encodeURIComponent(command), encodeURIComponent(SLASH_COMMAND));
      expect(tampered).not.toBe(body);
      const res = await commandsPOST(signedSlackRequest("/api/slack/commands", body, { tamperBody: tampered }));
      expect(res.status).toBe(401);
    }
    await ctx.current!.flush();
    expect(ctx.current!.store.kudos).toHaveLength(0);
    expect(ctx.current!.slack.posted).toHaveLength(0);
  });

  it("an unexpected failure gets a general apology (not one about sending kudos)", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    ctx.current!.store.getSettings = async () => {
      throw new Error("database down");
    };
    const res = await commandsPOST(signedSlackRequest("/api/slack/commands", commandParams(BALANCE_COMMAND).toString()));
    expect(((await res.json()) as Ephemeral).text).toBe("Sorry, something went wrong. Please try again.");
    quiet.mockRestore();
  });
});
