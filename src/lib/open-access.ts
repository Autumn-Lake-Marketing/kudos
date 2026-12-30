import { normalizeEmail } from "@/lib/auth/allowlist";
import type { SessionUser } from "@/lib/auth/authorize";

/**
 * Staging open access lets anyone use the app without signing in: a visitor with no real
 * session is treated as KUDOS_OPEN_ACCESS_EMAIL on the real Supabase data (they get admin only
 * if that email is an owner's or an admin's). Unlike demo mode it works on Vercel (kudos-staging
 * is itself a Vercel *production* deployment, so VERCEL_ENV can't tell staging apart). It needs an
 * explicit opt-in: KUDOS_OPEN_ACCESS=1 *and* KUDOS_ENVIRONMENT=staging *and* a
 * KUDOS_OPEN_ACCESS_EMAIL (there's no default). It is refused, loudly and fail-closed (normal
 * Slack sign-in), when KUDOS_ENVIRONMENT is "production", when KUDOS_ENVIRONMENT is unset on
 * Vercel, when NEXT_PUBLIC_SITE_URL's host is one of KUDOS_PRODUCTION_HOSTS, or when
 * KUDOS_OPEN_ACCESS_EMAIL is unset or blank.
 */
export function isOpenAccess(): boolean {
  const decision = openAccessDecision();
  if (decision.refused && !warned) {
    warned = true;
    console.error(`KUDOS_OPEN_ACCESS=1 is set but open access is OFF: ${decision.refused}. Everyone signs in with Slack as usual.`);
  }
  return decision.on;
}

let warned = false;

type Env = Record<string, string | undefined>;

/** Whether open access is on, and why not when the flag is set but refused. */
export function openAccessDecision(env: Env = process.env): { on: boolean; refused: string | null } {
  if (env.KUDOS_OPEN_ACCESS !== "1") return { on: false, refused: null };
  const environment = env.KUDOS_ENVIRONMENT?.trim().toLowerCase() || "";
  const refuse = (refused: string) => ({ on: false, refused });
  if (environment === "production") return refuse("KUDOS_ENVIRONMENT is production");
  if (!environment && env.VERCEL) return refuse("KUDOS_ENVIRONMENT is not set on Vercel (set it to staging on kudos-staging)");
  const host = siteHost(env.NEXT_PUBLIC_SITE_URL);
  if (host && productionHosts(env).includes(host)) return refuse(`${host} is a production host (KUDOS_PRODUCTION_HOSTS)`);
  if (environment !== "staging") return refuse("KUDOS_ENVIRONMENT must be staging");
  if (!env.KUDOS_OPEN_ACCESS_EMAIL?.trim()) return refuse("KUDOS_OPEN_ACCESS_EMAIL is not set (who every visitor counts as; there's no default)");
  return { on: true, refused: null };
}

function siteHost(url: string | undefined): string | null {
  if (!url?.trim()) return null;
  try {
    return new URL(url.trim()).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function productionHosts(env: Env): string[] {
  return (env.KUDOS_PRODUCTION_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

export const OPEN_ACCESS_BANNER = "Staging: open access, no login";

/** Not a Supabase user id (those are UUIDs), so the stand-in can't be mistaken for a real user. */
export const OPEN_ACCESS_USER_ID = "open-access";

/** Who every visitor counts as: KUDOS_OPEN_ACCESS_EMAIL, normalised; null when it's unset or blank. */
export function openAccessEmail(): string | null {
  const email = normalizeEmail(process.env.KUDOS_OPEN_ACCESS_EMAIL ?? "");
  return email || null;
}

/**
 * The stand-in for a visitor without a session (only reached while isOpenAccess(), which needs
 * KUDOS_OPEN_ACCESS_EMAIL); null when the email is missing, so nobody is signed in.
 */
export function openAccessUser(): SessionUser | null {
  const email = openAccessEmail();
  return email ? { id: OPEN_ACCESS_USER_ID, email, emailVerified: true } : null;
}

export function isOpenAccessUser(user: SessionUser | null): boolean {
  return user?.id === OPEN_ACCESS_USER_ID;
}
