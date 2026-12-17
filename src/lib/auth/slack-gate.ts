import type { Person } from "@/lib/domain/types";
import { normalizeEmail } from "./allowlist";

/**
 * Sign in with Slack (Supabase Auth's Slack (OIDC) provider) and the one rule for who may use the
 * Kudos website. Pure: the session code (src/lib/auth/session.ts) reads the Supabase user, the
 * workspace and the directory, and this decides. auth_email() in Postgres has the same rule for
 * row level security (20261213000100_kudos_slack_signin.sql).
 */

/** Supabase Auth's provider id for Sign in with Slack (OpenID Connect). */
export const SLACK_PROVIDER = "slack_oidc";

/** Where Supabase Auth keeps Slack's workspace (team) id: identity_data.custom_claims[this]. */
export const SLACK_TEAM_CLAIM = "https://slack.com/team_id";

/** The parts of a Supabase Auth user (auth.getUser()) the gate reads. */
export interface AuthUserLike {
  email?: string | null;
  email_confirmed_at?: string | null;
  identities?: { id?: string | null; provider?: string | null; identity_data?: Record<string, unknown> | null }[] | null;
}

/** One Slack sign-in linked to a Supabase account, as Supabase Auth saved it from Slack. */
export interface SlackSignIn {
  /** Slack's user id (the identity's provider id, `https://slack.com/user_id`). */
  slackUserId: string;
  /** The workspace they signed in to (`https://slack.com/team_id`), when Slack said. */
  teamId: string | null;
  /** The email Slack gave, and whether Slack says it's verified (`email_verified`). */
  email: string | null;
  emailVerified: boolean;
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

/**
 * Every Slack sign-in on the account: its `slack_oidc` identities. Read only from the identity
 * (written by Supabase Auth from Slack's userInfo on each sign-in), never from user_metadata, which
 * the signed-in user can change themselves. An account with no Slack identity (Google, email,
 * phone, anonymous) has none.
 */
export function slackSignInsOf(user: AuthUserLike | null | undefined): SlackSignIn[] {
  const out: SlackSignIn[] = [];
  for (const identity of user?.identities ?? []) {
    if (identity?.provider !== SLACK_PROVIDER) continue;
    const data = identity.identity_data ?? {};
    const slackUserId = text(identity.id) ?? text(data.provider_id) ?? text(data.sub);
    if (!slackUserId) continue;
    const claims = data.custom_claims;
    const teamId = claims && typeof claims === "object" ? text((claims as Record<string, unknown>)[SLACK_TEAM_CLAIM]) : null;
    out.push({ slackUserId, teamId, email: text(data.email), emailVerified: data.email_verified === true });
  }
  return out;
}

/** Why a signed-in account may not use Kudos. */
export type GateRefusal =
  /** No Slack sign-in on the account (another provider). */
  | "not_slack"
  /** Slack (or Supabase) hasn't verified the email, or the account's email isn't the Slack one. */
  | "unverified_email"
  /** Kudos doesn't know its own workspace (no KUDOS_SLACK_TEAM_ID and no bot token to ask Slack). */
  | "unknown_workspace"
  /** Signed in to another Slack workspace. */
  | "wrong_workspace"
  /** Not an active, non-guest, non-bot teammate the Slack sync saved with our workspace. */
  | "not_on_team";

export type GateDecision = { ok: true; signIn: SlackSignIn; person: Person } | { ok: false; reason: GateRefusal };

export interface GateInput {
  /** The Supabase account: its email and whether Supabase has it confirmed (email_confirmed_at). */
  account: { email: string | null; emailConfirmed: boolean };
  /** slackSignInsOf(the account). */
  signIns: SlackSignIn[];
  /** Kudos' workspace: KUDOS_SLACK_TEAM_ID, else the bot's own (auth.test); null when neither is set up. */
  workspaceTeamId: string | null;
  /** Directory rows found for the sign-in (by Slack user id or email). Each is checked here again. */
  people: Person[];
}

/**
 * A teammate who counts: active, not a guest, not a bot, with an email, and saved by the Slack
 * sync with our workspace (a row the sync hasn't given one yet doesn't count; auth_email() has the
 * same rule).
 */
export function isCountedTeammate(person: Person, workspaceTeamId: string): boolean {
  return person.isActive && !person.isGuest && !person.isBot && person.email !== null && person.slackTeamId === workspaceTeamId;
}

/**
 * Who may use the Kudos website: a Slack sign-in (1) whose email Slack verified and Supabase
 * confirmed, and is the account's email, (2) to Kudos' own workspace (refused when that isn't
 * set up), (3) by an active, non-guest, non-bot teammate the Slack sync saved with that workspace,
 * matched by their Slack user id, else by email for a row no Slack user is linked to yet.
 * Everything else is refused, owners on the allowlist included.
 */
export function kudosGate(input: GateInput): GateDecision {
  const refuse = (reason: GateRefusal): GateDecision => ({ ok: false, reason });
  if (input.signIns.length === 0) return refuse("not_slack");

  const email = input.account.email ? normalizeEmail(input.account.email) : "";
  const verified = input.signIns.filter((s) => input.account.emailConfirmed && email !== "" && s.emailVerified && s.email !== null && normalizeEmail(s.email) === email);
  if (verified.length === 0) return refuse("unverified_email");

  const team = input.workspaceTeamId?.trim();
  if (!team) return refuse("unknown_workspace");
  const ours = verified.filter((s) => s.teamId === team);
  if (ours.length === 0) return refuse("wrong_workspace");

  // The same choice as auth_email(): a row by Slack user id (of any sign-in to our workspace: an old
  // Slack account linked to the same email may come first), else by email a row no Slack user is
  // linked to yet (never someone else's); among several, the lowest people.id.
  const counted = input.people.filter((p) => isCountedTeammate(p, team)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const bySlackId = counted.find((p) => p.slackUserId !== null && ours.some((s) => s.slackUserId === p.slackUserId));
  if (bySlackId) return { ok: true, signIn: ours.find((s) => s.slackUserId === bySlackId.slackUserId)!, person: bySlackId };
  const byEmail = counted.find((p) => p.slackUserId === null && p.email !== null && normalizeEmail(p.email) === email);
  if (!byEmail) return refuse("not_on_team");
  return { ok: true, signIn: ours[0]!, person: byEmail };
}

/** Where a refused session is sent once it's signed out. */
export function notAllowedPath(reason: GateRefusal): string {
  return reason === "unknown_workspace" ? "/not-allowed?reason=setup" : "/not-allowed";
}
