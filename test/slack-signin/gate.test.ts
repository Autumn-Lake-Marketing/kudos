import { describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { isCountedTeammate, kudosGate, notAllowedPath, SLACK_PROVIDER, SLACK_TEAM_CLAIM, slackSignInsOf, type GateInput, type SlackSignIn } from "@/lib/auth/slack-gate";
import type { Person } from "@/lib/domain/types";

/** Slack sign-in step 3: the one pure rule for who may use the website (src/lib/auth/slack-gate.ts). */
const TEAM = "T0KUDOS";
const MAYA = "maya.cohen@example.com";

const person = (over: Partial<Person> = {}): Person => ({
  id: "p-maya",
  slackUserId: "U0MAYA",
  email: MAYA,
  displayName: "Maya",
  realName: "Maya Cohen",
  avatarUrl: null,
  title: null,
  isActive: true,
  isBot: false,
  isGuest: false,
  slackTeamId: TEAM,
  ...over,
});
const signIn = (over: Partial<SlackSignIn> = {}): SlackSignIn => ({ slackUserId: "U0MAYA", teamId: TEAM, email: MAYA, emailVerified: true, ...over });
const input = (over: Partial<GateInput> = {}): GateInput => ({
  account: { email: MAYA, emailConfirmed: true },
  signIns: [signIn()],
  workspaceTeamId: TEAM,
  people: [person()],
  ...over,
});
const identity = (data: Record<string, unknown>, id: string | null = "U0MAYA", provider = SLACK_PROVIDER) => ({ id, provider, identity_data: data });

describe("slackSignInsOf: Slack sign-ins on a Supabase account, from the identity Supabase Auth wrote", () => {
  it("reads Slack's user id, workspace, email and email_verified", () => {
    const user = {
      email: MAYA,
      identities: [identity({ sub: "U0MAYA", provider_id: "U0MAYA", email: MAYA, email_verified: true, custom_claims: { [SLACK_TEAM_CLAIM]: TEAM }, name: "Maya" })],
    };
    expect(slackSignInsOf(user)).toEqual([{ slackUserId: "U0MAYA", teamId: TEAM, email: MAYA, emailVerified: true }]);
  });

  it("an account with no Slack identity (Google, email, phone, anonymous) has none", () => {
    expect(slackSignInsOf({ email: MAYA, identities: [identity({ email: MAYA, email_verified: true }, "g-1", "google")] })).toEqual([]);
    expect(slackSignInsOf({ email: MAYA, identities: [] })).toEqual([]);
    expect(slackSignInsOf({ email: MAYA })).toEqual([]);
    expect(slackSignInsOf(null)).toEqual([]);
  });

  it("never reads user_metadata (the user can change it): only the identity counts", () => {
    const user = {
      email: MAYA,
      user_metadata: { custom_claims: { [SLACK_TEAM_CLAIM]: TEAM }, email_verified: true },
      identities: [identity({ email: MAYA, email_verified: false, custom_claims: { [SLACK_TEAM_CLAIM]: "T0OTHER" } })],
    } as Parameters<typeof slackSignInsOf>[0];
    expect(slackSignInsOf(user)).toEqual([{ slackUserId: "U0MAYA", teamId: "T0OTHER", email: MAYA, emailVerified: false }]);
  });

  it("email_verified must be the boolean true; a missing or odd team claim is no team", () => {
    expect(slackSignInsOf({ identities: [identity({ email: MAYA, email_verified: "true" })] })[0]).toMatchObject({ emailVerified: false, teamId: null });
    expect(slackSignInsOf({ identities: [identity({ email: MAYA, email_verified: true, custom_claims: { [SLACK_TEAM_CLAIM]: 42 } })] })[0]!.teamId).toBeNull();
    expect(slackSignInsOf({ identities: [identity({ email: MAYA, email_verified: true, custom_claims: "T0KUDOS" })] })[0]!.teamId).toBeNull();
    expect(slackSignInsOf({ identities: [identity({ email: MAYA, email_verified: true, [SLACK_TEAM_CLAIM]: TEAM })] })[0]!.teamId).toBeNull();
  });

  it("the Slack user id falls back to provider_id / sub; an identity with none is skipped", () => {
    expect(slackSignInsOf({ identities: [identity({ provider_id: "U0A" }, null)] })[0]!.slackUserId).toBe("U0A");
    expect(slackSignInsOf({ identities: [identity({ sub: "U0B" }, "  ")] })[0]!.slackUserId).toBe("U0B");
    expect(slackSignInsOf({ identities: [identity({ email: MAYA }, null)] })).toEqual([]);
  });

  it("every Slack identity is kept (Supabase links two Slack accounts with the same verified email)", () => {
    const user = { identities: [identity({ email: MAYA, email_verified: true, custom_claims: { [SLACK_TEAM_CLAIM]: "T0OTHER" } }, "U0ELSE"), identity({ email: MAYA, email_verified: true, custom_claims: { [SLACK_TEAM_CLAIM]: TEAM } })] };
    expect(slackSignInsOf(user).map((s) => s.teamId)).toEqual(["T0OTHER", TEAM]);
  });
});

describe("kudosGate", () => {
  it("lets in a verified Slack sign-in from our workspace by a teammate on the team", () => {
    expect(kudosGate(input())).toEqual({ ok: true, signIn: signIn(), person: person() });
  });

  it("refuses an account with no Slack sign-in (another provider)", () => {
    expect(kudosGate(input({ signIns: [] }))).toEqual({ ok: false, reason: "not_slack" });
  });

  it("refuses an email Slack didn't verify, an unconfirmed account, or a Slack email that isn't the account's", () => {
    expect(kudosGate(input({ signIns: [signIn({ emailVerified: false })] }))).toEqual({ ok: false, reason: "unverified_email" });
    expect(kudosGate(input({ account: { email: MAYA, emailConfirmed: false } }))).toEqual({ ok: false, reason: "unverified_email" });
    expect(kudosGate(input({ signIns: [signIn({ email: "someone.else@example.com" })] }))).toEqual({ ok: false, reason: "unverified_email" });
    expect(kudosGate(input({ signIns: [signIn({ email: null })] }))).toEqual({ ok: false, reason: "unverified_email" });
    expect(kudosGate(input({ account: { email: null, emailConfirmed: true } }))).toEqual({ ok: false, reason: "unverified_email" });
    // Case and spaces don't matter.
    expect(kudosGate(input({ signIns: [signIn({ email: ` ${MAYA.toUpperCase()} ` })] })).ok).toBe(true);
  });

  it("refuses everyone when Kudos doesn't know its workspace", () => {
    for (const workspaceTeamId of [null, "", "  "]) expect(kudosGate(input({ workspaceTeamId }))).toEqual({ ok: false, reason: "unknown_workspace" });
  });

  it("refuses a sign-in to another workspace (or one Slack didn't name)", () => {
    expect(kudosGate(input({ signIns: [signIn({ teamId: "T0OTHER" })] }))).toEqual({ ok: false, reason: "wrong_workspace" });
    expect(kudosGate(input({ signIns: [signIn({ teamId: null })] }))).toEqual({ ok: false, reason: "wrong_workspace" });
    // The same team, another case, is another team (Slack ids are exact).
    expect(kudosGate(input({ signIns: [signIn({ teamId: TEAM.toLowerCase() })] }))).toEqual({ ok: false, reason: "wrong_workspace" });
  });

  it("with two Slack sign-ins to our workspace (an old account first), the one on the team counts, in either order", () => {
    const old = signIn({ slackUserId: "U0OLDACCOUNT" });
    const current = signIn();
    for (const signIns of [[old, current], [current, old]]) {
      expect(kudosGate(input({ signIns })), signIns[0]!.slackUserId).toMatchObject({ ok: true, signIn: { slackUserId: "U0MAYA" }, person: { id: "p-maya" } });
    }
  });

  it("two sign-ins to our workspace each matching a counted row: the lowest people.id, as auth_email(), in either order", () => {
    const a = signIn({ slackUserId: "U0AAA" });
    const b = signIn({ slackUserId: "U0BBB" });
    const people = [
      person({ id: "20000000-0000-4000-8000-000000000002", slackUserId: "U0AAA", email: "a.row@example.com" }),
      person({ id: "20000000-0000-4000-8000-000000000001", slackUserId: "U0BBB", email: "b.row@example.com" }),
    ];
    for (const signIns of [[a, b], [b, a]]) {
      expect(kudosGate(input({ signIns, people })), signIns[0]!.slackUserId).toMatchObject({
        ok: true,
        signIn: { slackUserId: "U0BBB" },
        person: { id: "20000000-0000-4000-8000-000000000001" },
      });
    }
  });

  it("with two linked Slack sign-ins, the one from our workspace counts", () => {
    const decision = kudosGate(input({ signIns: [signIn({ teamId: "T0OTHER", slackUserId: "U0ELSE" }), signIn()] }));
    expect(decision).toMatchObject({ ok: true, signIn: { teamId: TEAM, slackUserId: "U0MAYA" } });
    // An unverified one from our workspace doesn't, even next to a verified one from elsewhere.
    expect(kudosGate(input({ signIns: [signIn({ teamId: "T0OTHER" }), signIn({ emailVerified: false })] }))).toEqual({ ok: false, reason: "wrong_workspace" });
  });

  it("refuses someone not in the directory, someone who left, a guest, a bot, or someone saved as from another workspace", () => {
    expect(kudosGate(input({ people: [] }))).toEqual({ ok: false, reason: "not_on_team" });
    expect(kudosGate(input({ people: [person({ isActive: false })] }))).toEqual({ ok: false, reason: "not_on_team" });
    expect(kudosGate(input({ people: [person({ isGuest: true })] }))).toEqual({ ok: false, reason: "not_on_team" });
    expect(kudosGate(input({ people: [person({ isBot: true })] }))).toEqual({ ok: false, reason: "not_on_team" });
    expect(kudosGate(input({ people: [person({ slackTeamId: "T0OTHER" })] }))).toEqual({ ok: false, reason: "not_on_team" });
  });

  it("owners on the allowlist must be on the team too", () => {
    const owner = PLACEHOLDER_OWNER_EMAILS[0]!;
    const ownerIn = input({ account: { email: owner, emailConfirmed: true }, signIns: [signIn({ email: owner, slackUserId: "U0OWNER" })] });
    expect(kudosGate({ ...ownerIn, people: [] })).toEqual({ ok: false, reason: "not_on_team" });
    expect(kudosGate({ ...ownerIn, people: [person({ id: "p-owner", email: owner, slackUserId: "U0OWNER" })] }).ok).toBe(true);
  });

  it("matches by Slack user id first, else by email; a row the caller passed that doesn't match is ignored", () => {
    // By Slack id, even if the directory's email is out of date.
    expect(kudosGate(input({ people: [person({ email: "old.address@example.com" })] }))).toMatchObject({ ok: true, person: { id: "p-maya" } });
    // By email, with no Slack id saved yet (a placeholder from the CSV import).
    expect(kudosGate(input({ people: [person({ slackUserId: null })] }))).toMatchObject({ ok: true, person: { id: "p-maya" } });
    // Neither matches: someone else's row never lets anyone in.
    expect(kudosGate(input({ people: [person({ id: "p-dan", slackUserId: "U0DAN", email: "dan.levi@example.com" })] }))).toEqual({ ok: false, reason: "not_on_team" });
    // The Slack-id row counts first, even next to an unlinked row with the same email.
    const both = [person({ id: "p-email", slackUserId: null }), person({ id: "p-slack", email: "maya.old@example.com" })];
    expect(kudosGate(input({ people: both }))).toMatchObject({ ok: true, person: { id: "p-slack" } });
  });

  it("by email only a row no Slack user is linked to yet: never another Slack user's row with the same (stale) email", () => {
    // Someone else's Slack id on the row with this email: not theirs to take over.
    expect(kudosGate(input({ people: [person({ id: "p-other", slackUserId: "U0OTHER" })] }))).toEqual({ ok: false, reason: "not_on_team" });
    // Their own Slack-id row left; an active row of someone else's with the email doesn't stand in.
    expect(kudosGate(input({ people: [person({ id: "p-slack", isActive: false }), person({ id: "p-other", slackUserId: "U0OTHER" })] }))).toEqual({ ok: false, reason: "not_on_team" });
    expect(kudosGate(input({ people: [person({ id: "p-unlinked", slackUserId: null })] }))).toMatchObject({ ok: true, person: { id: "p-unlinked" } });
  });

  it("a counted row needs an email (as auth_email(), which answers with it)", () => {
    expect(isCountedTeammate(person({ email: null }), TEAM)).toBe(false);
    expect(kudosGate(input({ people: [person({ email: null })] }))).toEqual({ ok: false, reason: "not_on_team" });
  });

  it("a row the Slack sync hasn't given a workspace doesn't count yet (as auth_email() in Postgres)", () => {
    expect(isCountedTeammate(person(), TEAM)).toBe(true);
    expect(isCountedTeammate(person({ slackTeamId: null }), TEAM)).toBe(false);
    expect(isCountedTeammate(person({ slackTeamId: undefined }), TEAM)).toBe(false);
    expect(kudosGate(input({ people: [person({ slackTeamId: null })] }))).toEqual({ ok: false, reason: "not_on_team" });
  });

  it("checks run in order: provider, email, workspace, team", () => {
    expect(kudosGate({ account: { email: null, emailConfirmed: false }, signIns: [], workspaceTeamId: null, people: [] })).toEqual({ ok: false, reason: "not_slack" });
    expect(kudosGate(input({ signIns: [signIn({ emailVerified: false, teamId: "T0OTHER" })], workspaceTeamId: null, people: [] }))).toEqual({ ok: false, reason: "unverified_email" });
    expect(kudosGate(input({ signIns: [signIn({ teamId: "T0OTHER" })], workspaceTeamId: null, people: [] }))).toEqual({ ok: false, reason: "unknown_workspace" });
    expect(kudosGate(input({ signIns: [signIn({ teamId: "T0OTHER" })], people: [] }))).toEqual({ ok: false, reason: "wrong_workspace" });
  });

  it("refused sessions land on the team page, or the setup page when the workspace is unknown", () => {
    for (const reason of ["not_slack", "unverified_email", "wrong_workspace", "not_on_team"] as const) expect(notAllowedPath(reason)).toBe("/not-allowed");
    expect(notAllowedPath("unknown_workspace")).toBe("/not-allowed?reason=setup");
  });
});
