import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { REFUSED_PATH } from "@/lib/auth/guards";
import { getSessionState, getSessionUser } from "@/lib/auth/session";
import { safeNextPath } from "@/lib/auth/redirect";
import { isOpenAccess } from "@/lib/open-access";
import { signInWithSlack } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const { next, error } = await searchParams;
  const nextPath = safeNextPath(next);
  // Staging open access has no sign-in at all, so skip straight past this page.
  if (isOpenAccess() || (await getSessionUser())) redirect(nextPath);
  // A session the Kudos gate refuses is signed out first (then "You're not on the Kudos team").
  if ((await getSessionState()).kind === "refused") redirect(REFUSED_PATH);

  return (
    <main className="center-card">
      <div className="card narrow">
        <h1 className="brand">🎉 Kudos</h1>
        <p className="muted">Recognize the people who make work better.</p>
        {error === "site_url" ? (
          <p className="error">Sign-in isn&apos;t set up yet: the site address (NEXT_PUBLIC_SITE_URL) is missing. Ask an admin.</p>
        ) : error ? (
          <p className="error">Sign-in didn&apos;t work. Please try again.</p>
        ) : null}
        <form action={signInWithSlack}>
          <input type="hidden" name="next" value={nextPath} />
          <button type="submit" className="button primary wide">
            Sign in with Slack
          </button>
        </form>
        <p className="muted small">Use your work Slack account.</p>
      </div>
    </main>
  );
}
