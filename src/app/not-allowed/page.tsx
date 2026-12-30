import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Not allowed" };

/**
 * Where people Kudos won't let in end up. No reason: a sign-in the Kudos gate refused (already
 * signed out): not a Slack sign-in, another workspace, or not on the team. `?reason=admin`: a
 * signed-in teammate on an admin page (still signed in). `?reason=setup`: Kudos doesn't know its
 * Slack workspace, so nobody can sign in yet.
 */
export default async function NotAllowedPage({ searchParams }: { searchParams: Promise<{ reason?: string | string[] }> }) {
  const { reason } = await searchParams;
  if (reason === "admin") {
    return (
      <Card title="Admins only" body="This part of Kudos is limited to the admin team." href="/" link="Back to Kudos" />
    );
  }
  if (reason === "setup") {
    return (
      <Card
        title="Sign-in isn't set up yet"
        body="Kudos doesn't know which Slack workspace is ours yet, so nobody can sign in. Ask a Kudos admin to finish the setup."
        href="/login"
        link="Try again"
      />
    );
  }
  return (
    <Card
      title="You're not on the Kudos team"
      body="Kudos is for the people in our Slack workspace. Sign in with your work Slack account. If you did and still see this, ask a Kudos admin to check that you're in the team directory."
      href="/login"
      link="Sign in with Slack"
    />
  );
}

function Card({ title, body, href, link }: { title: string; body: string; href: string; link: string }) {
  return (
    <main className="center-card">
      <div className="card narrow">
        <h1>{title}</h1>
        <p className="muted">{body}</p>
        <Link href={href} className="button">
          {link}
        </Link>
      </div>
    </main>
  );
}
