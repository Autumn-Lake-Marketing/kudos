import "server-only";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { cache } from "react";
import { isDemoMode, demoUserEmail } from "@/lib/demo";
import { isOpenAccess, openAccessUser } from "@/lib/open-access";
import { createUserSupabase } from "@/lib/supabase/server";
import { normalizeEmail } from "./allowlist";
import type { SessionUser } from "./authorize";
import { rosterCandidates } from "./roster";
import { kudosGate, slackSignInsOf, type GateRefusal } from "./slack-gate";
import { signInWorkspaceTeamId } from "./workspace";

/**
 * A request's sign-in: none, a real Supabase session the Kudos gate refuses (kudosGate(): not a
 * Slack sign-in, an unverified email, another workspace, not on the team), or a teammate.
 */
export type SessionState = { kind: "signed_out" } | { kind: "refused"; reason: GateRefusal } | { kind: "ok"; user: SessionUser };

/**
 * The gate for a real Supabase user (verified with Supabase Auth, not just the cookie): their
 * Slack identity, Kudos' workspace and the directory (read with their own session). Also used by
 * the sign-in callback right after the code exchange. The signed-in user's email is their
 * directory row's (what auth_email() answers), so a teammate matched by Slack user id is found
 * everywhere by it. Throws when the directory or Slack can't be read (nobody is signed out).
 */
export async function gateSession(supabase: SupabaseClient, user: User): Promise<SessionState> {
  const signIns = slackSignInsOf(user);
  const email = user.email?.trim() || null;
  // No Slack sign-in: refused without asking Slack or the directory.
  const [workspaceTeamId, people] = signIns.length > 0 ? await Promise.all([signInWorkspaceTeamId(), rosterCandidates(supabase, signIns, email)]) : [null, []];
  const decision = kudosGate({ account: { email, emailConfirmed: Boolean(user.email_confirmed_at) }, signIns, workspaceTeamId, people });
  if (!decision.ok) return { kind: "refused", reason: decision.reason };
  return {
    kind: "ok",
    user: {
      id: user.id,
      email: decision.person.email ? normalizeEmail(decision.person.email) : email,
      emailVerified: true,
      signInMethod: "slack",
      slackUserId: decision.signIn.slackUserId,
    },
  };
}

/** This request's sign-in (once per request). Demo mode is its signed-in demo user. */
export const getSessionState = cache(async (): Promise<SessionState> => {
  if (isDemoMode()) return { kind: "ok", user: { id: "demo-user", email: demoUserEmail(), emailVerified: true } };
  const supabase = await createUserSupabase();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return { kind: "signed_out" };
  return gateSession(supabase, data.user);
});

/**
 * The signed-in teammate, or null: signed out, or a session the gate refuses (so every caller
 * fails closed). With staging open access on, a visitor without a real session gets the
 * open-access stand-in instead of null; a refused real session doesn't.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const state = await getSessionState();
  if (state.kind === "ok") return state.user;
  if (state.kind === "signed_out" && isOpenAccess()) return openAccessUser();
  return null;
}
