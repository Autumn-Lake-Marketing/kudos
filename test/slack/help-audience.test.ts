/**
 * `/kudos help` (and an older manifest's `/kudos-help`) lists everything the person can do.
 * Slack's autocomplete is the same for everyone; the help reply is where it's personal:
 * the points line follows effectiveGiving() (their switch, their counted role, the giving mode),
 * admins, super admins and owners get a link to Kudos admin, and with points off for the company
 * there are no points or prizes lines.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { KudosRole } from "@/lib/domain/types";
import { ensurePeople } from "@/lib/people/sync";
import { handleSlashCommand, helpText } from "@/lib/slack/handlers";
import { HELP_COMMAND } from "@/lib/slack/ids";
import { commandParams, setup, slashParams } from "./fixtures";

type Ephemeral = { response_type: string; text: string };
type Ctx = ReturnType<typeof setup>;

const SITE = "https://kudos.example.com";
const POINTS_LINE = "`/kudos @teammate +25 thanks!` adds points";
const ADMIN_LINE = `• <${SITE}/admin|Open Kudos admin> on the Kudos site`;
const COMMAND_LINES = [
  "`/kudos @teammate your message`",
  "Or pick *Give kudos* from the ⋯ menu on any message",
];
const POINTS_COMMANDS = ["`/kudos` on its own shows your points", "`/kudos balance` shows your points balance", "`/kudos prizes` shows prizes you can redeem"];
const FORM_LINE = "`/kudos @teammate` with no message opens a form";
const FORM_LINE_POINTS_OFF = "`/kudos` on its own opens a form";

/** Everyone in the directory, plus an owner (allowlisted email) whose own row is a member. */
async function team(options: { mode?: "everyone" | "admins_only"; pointsEnabled?: boolean } = {}) {
  const ctx = setup();
  ctx.slack.users.push({ id: "U0OWNER", profile: { email: PLACEHOLDER_OWNER_EMAILS[0], display_name: "Owner", real_name: "Owner Person" } });
  await ensurePeople(ctx.deps, ["U0GIVER", "U0ALICE", "U0BOB", "U0CARA", "U0OWNER"]);
  ctx.store.settings.givingMode = options.mode ?? "everyone";
  ctx.store.settings.pointsEnabled = options.pointsEnabled ?? true;
  return ctx;
}

const personId = (ctx: Ctx, slackId: string) => ctx.store.people.find((p) => p.slackUserId === slackId)!.id;
const setRole = (ctx: Ctx, slackId: string, role: KudosRole) => ctx.store.setRole(personId(ctx, slackId), role);

/** `/kudos-help` as `user`; checks `/kudos help` says exactly the same. */
async function help(ctx: Ctx, user = "U0GIVER"): Promise<string> {
  const reply = (await (await handleSlashCommand(ctx.deps, commandParams(HELP_COMMAND, "", user))).json()) as Ephemeral;
  expect(reply.response_type).toBe("ephemeral");
  const old = (await (await handleSlashCommand(ctx.deps, slashParams("help", user))).json()) as Ephemeral;
  expect(old.text).toBe(reply.text);
  return reply.text;
}

function expectEveryoneLines(text: string, pointsEnabled = true) {
  for (const line of COMMAND_LINES) expect(text).toContain(line);
  expect(text).toContain(pointsEnabled ? FORM_LINE : FORM_LINE_POINTS_OFF);
  expect(text).not.toContain(pointsEnabled ? FORM_LINE_POINTS_OFF : FORM_LINE);
  expect(text).not.toMatch(/\/kudos-(balance|prizes|help)/);
  expect(text).toContain("Type `/kudos help` any time to see this list.");
}

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE));
afterEach(() => vi.unstubAllEnvs());

describe("a member", () => {
  it("in admin-only mode: no points line and no admin line, but balance, prizes and help", async () => {
    const ctx = await team({ mode: "admins_only" });
    const text = await help(ctx);
    expectEveryoneLines(text);
    for (const line of POINTS_COMMANDS) expect(text).toContain(line);
    expect(text).not.toContain("+25");
    expect(text).not.toContain(POINTS_LINE);
    expect(text).not.toContain("Kudos admin");
    expect(text).not.toContain("/admin");
  });

  it("in everyone mode: the points line, still no admin line", async () => {
    const ctx = await team();
    const text = await help(ctx);
    expectEveryoneLines(text);
    expect(text).toContain(POINTS_LINE);
    for (const line of POINTS_COMMANDS) expect(text).toContain(line);
    expect(text).not.toContain("Kudos admin");
  });

  it("with their own giving switched off: no points line (as the form and the balance)", async () => {
    const ctx = await team();
    await ctx.store.savePersonGiving({ personId: personId(ctx, "U0GIVER"), canGive: false, allowance: null, resetPeriod: null });
    const text = await help(ctx);
    expect(text).not.toContain("+25");
    expect(text).toContain("`/kudos balance`");
    expect(text).toContain("`/kudos` on its own shows your points and the prizes you can redeem");
  });

  it("not in the directory yet: added from Slack (as /kudos balance does) with the company default, and no admin line", async () => {
    const ctx = setup();
    expect(await help(ctx)).toContain(POINTS_LINE);
    expect(ctx.store.people.map((p) => p.slackUserId)).toEqual(["U0GIVER"]);
    ctx.store.settings.givingMode = "admins_only";
    const text = await help(ctx);
    expect(text).not.toContain("+25");
    expect(text).not.toContain("Kudos admin");
  });
});

describe("people who aren't teammates here", () => {
  /** Fictional Slack people who were never synced: a guest and someone from another organization. */
  function withOutsiders() {
    const ctx = setup();
    ctx.slack.users.push(
      { id: "U0GUEST", team_id: "T0KUDOS", is_restricted: true, profile: { email: PLACEHOLDER_OWNER_EMAILS[0], display_name: "Gail Guest" } },
      { id: "U0OTHER", team_id: "T0PARTNER", profile: { email: "partner.person@example.com", display_name: "Pat Partner" } },
    );
    return ctx;
  }

  it.each(["U0GUEST", "U0OTHER"])("%s, never synced, gets no +25 and no admin line (even with an allowlisted email), and isn't added", async (user) => {
    const ctx = withOutsiders();
    const text = await help(ctx, user);
    expectEveryoneLines(text);
    expect(text).not.toContain("+25");
    expect(text).not.toContain("Kudos admin");
    expect(ctx.store.people.find((p) => p.slackUserId === user)).toBeUndefined();
  });

  it("someone Slack doesn't know gets no +25 and no admin line", async () => {
    const ctx = setup();
    const text = await help(ctx, "U0NOBODY");
    expect(text).not.toContain("+25");
    expect(text).not.toContain("Kudos admin");
  });
});

describe("an admin", () => {
  it.each(["everyone", "admins_only"] as const)("in %s mode: the points line and the admin line", async (mode) => {
    const ctx = await team({ mode });
    await setRole(ctx, "U0GIVER", "admin");
    const text = await help(ctx);
    expectEveryoneLines(text);
    expect(text).toContain(POINTS_LINE);
    for (const line of POINTS_COMMANDS) expect(text).toContain(line);
    expect(text).toContain(`*Kudos admin* :gear:\n${ADMIN_LINE}`);
  });

  it("whose own switch is off keeps the admin line but not the points line", async () => {
    const ctx = await team({ mode: "admins_only" });
    await setRole(ctx, "U0GIVER", "admin");
    await ctx.store.savePersonGiving({ personId: personId(ctx, "U0GIVER"), canGive: false, allowance: null, resetPeriod: null });
    const text = await help(ctx);
    expect(text).not.toContain("+25");
    expect(text).toContain(ADMIN_LINE);
  });

  it.each(["admin", "super_admin"] as const)("a counted %s with no email keeps their points but gets no admin line (no admin access without an email)", async (role) => {
    const ctx = await team({ mode: "admins_only" });
    await setRole(ctx, "U0GIVER", role);
    ctx.store.people.find((p) => p.slackUserId === "U0GIVER")!.email = null;
    const text = await help(ctx);
    expect(text).toContain(POINTS_LINE);
    expect(text).not.toContain("Kudos admin");
  });

  it("who left or became a guest is a member here: no admin line and no points line", async () => {
    const ctx = await team({ mode: "admins_only" });
    await setRole(ctx, "U0GIVER", "admin");
    const giver = ctx.store.people.find((p) => p.slackUserId === "U0GIVER")!;
    giver.isGuest = true;
    let text = await help(ctx);
    expect(text).not.toContain("Kudos admin");
    expect(text).not.toContain("+25");
    giver.isGuest = false;
    giver.isActive = false;
    text = await help(ctx);
    expect(text).not.toContain("Kudos admin");
    expect(text).not.toContain("+25");
  });
});

describe("a super admin and an owner", () => {
  it("a super admin: the points line in both modes and the admin line", async () => {
    const ctx = await team({ mode: "admins_only" });
    await setRole(ctx, "U0GIVER", "super_admin");
    let text = await help(ctx);
    expect(text).toContain(POINTS_LINE);
    expect(text).toContain(ADMIN_LINE);
    ctx.store.settings.givingMode = "everyone";
    text = await help(ctx);
    expect(text).toContain(POINTS_LINE);
    expect(text).toContain(ADMIN_LINE);
  });

  it("an owner whose Slack account isn't in the directory yet is added and gets the admin line", async () => {
    const ctx = setup();
    ctx.slack.users.push({ id: "U0NEWOWNER", profile: { email: PLACEHOLDER_OWNER_EMAILS[0], display_name: "New Owner" } });
    expect(await help(ctx, "U0NEWOWNER")).toContain(ADMIN_LINE);
    expect(ctx.store.people.find((p) => p.slackUserId === "U0NEWOWNER")).toBeDefined();
  });

  it("an owner (allowlisted email) always gets the admin line; their points follow their own row's role", async () => {
    const ctx = await team({ mode: "admins_only" });
    let text = await help(ctx, "U0OWNER");
    expect(text).toContain(ADMIN_LINE);
    // A member row in admin-only mode gives no points, owner or not.
    expect(text).not.toContain("+25");
    await setRole(ctx, "U0OWNER", "super_admin");
    text = await help(ctx, "U0OWNER");
    expect(text).toContain(POINTS_LINE);
    expect(text).toContain(ADMIN_LINE);
  });
});

describe("points off for the company", () => {
  it.each([
    ["a member", "member"],
    ["an admin", "admin"],
    ["a super admin", "super_admin"],
  ] as const)("%s sees no points, balance or prizes lines", async (_who, role) => {
    const ctx = await team({ pointsEnabled: false });
    await setRole(ctx, "U0GIVER", role);
    const text = await help(ctx);
    expectEveryoneLines(text, false);
    expect(text).not.toMatch(/points|balance|prizes|\+25/i);
    // Admin is still admin when points are off.
    if (role === "member") expect(text).not.toContain("Kudos admin");
    else expect(text).toContain(ADMIN_LINE);
  });
});

describe("the help text itself", () => {
  it("names the subcommands, never the old commands", () => {
    const text = helpText({ hasTypes: true, pointsEnabled: true, canGivePoints: true, isAdmin: true });
    for (const command of ["`/kudos`", "`/kudos balance`", "`/kudos prizes`", "`/kudos help`"]) expect(text).toContain(command);
    expect(text).not.toMatch(/\/kudos-/);
  });

  it("puts each section in its own paragraph, in a fixed order", () => {
    expect(helpText({ hasTypes: true, pointsEnabled: true, canGivePoints: true, isAdmin: true })).toBe(
      [
        "*Give kudos* :tada:",
        "• `/kudos @teammate your message`",
        "• `/kudos @teammate @another thanks for the launch!` recognizes several people at once",
        "• `/kudos @teammate +25 thanks!` adds points (`@a +25 @b +10` gives each their own amount)",
        "• `/kudos @teammate` with no message opens a form: pick a kudos type for its card and a ready-to-send message (you can edit it)",
        "• Or pick *Give kudos* from the ⋯ menu on any message",
        "",
        "*Points and prizes* :gem:",
        "• `/kudos` on its own shows your points, with buttons to give kudos and redeem prizes",
        "• `/kudos balance` shows your points balance",
        "• `/kudos prizes` shows prizes you can redeem",
        "",
        "*Kudos admin* :gear:",
        ADMIN_LINE,
        "",
        "Type `/kudos help` any time to see this list.",
      ].join("\n"),
    );
  });

  it("without a site URL the admin line still says where to go", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    const text = helpText({ isAdmin: true });
    expect(text).toContain("• Open *Admin* on the Kudos site");
    expect(text).not.toContain("<");
  });

  it("points off overrides the giving switch (no points line even if they could give)", () => {
    expect(helpText({ pointsEnabled: false, canGivePoints: true })).not.toContain("+25");
  });
});

describe("super-only actions never show up in a regular admin's help", () => {
  // Limits, per-person giving, resets, points by hand, roles, the giving mode and the approval mode.
  const SUPER_ONLY = /limit|allowance|reset|role|giving mode|admin-only|by hand|adjust|approv|super admin/i;

  it("a regular admin gets the admin link and nothing about super-only actions; a super admin gets the same admin line", async () => {
    const ctx = await team();
    await setRole(ctx, "U0ALICE", "admin");
    await setRole(ctx, "U0BOB", "super_admin");
    const admin = await help(ctx, "U0ALICE");
    expect(admin).toContain(ADMIN_LINE);
    expect(admin).not.toMatch(SUPER_ONLY);
    const superAdmin = await help(ctx, "U0BOB");
    expect(superAdmin).toContain(ADMIN_LINE);
    // Admin-only point giving too: the admin keeps their points line, still nothing super-only.
    ctx.store.settings.givingMode = "admins_only";
    expect(await help(ctx, "U0ALICE")).not.toMatch(SUPER_ONLY);
  });
});
