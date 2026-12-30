"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/lib/auth/redirect";
import { SLACK_PROVIDER } from "@/lib/auth/slack-gate";
import { isDemoMode } from "@/lib/demo";
import { isOpenAccess } from "@/lib/open-access";
import { createUserSupabase } from "@/lib/supabase/server";

/**
 * Where Slack (through Supabase Auth) should send people back to. Deployed (on Vercel) it's always
 * NEXT_PUBLIC_SITE_URL: the request's Host / X-Forwarded-Host headers are never trusted there, and
 * without the setting sign-in fails with a clear message instead. Only local development falls
 * back to the request.
 */
async function siteOrigin(): Promise<string> {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  if (process.env.VERCEL) throw new Error("NEXT_PUBLIC_SITE_URL isn't set, so sign-in can't say where to come back to. Set it in Vercel (see the README).");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/**
 * Sign in with Slack: Supabase Auth's Slack (OIDC) provider, back through /auth/callback, which
 * runs the Kudos gate (src/lib/auth/slack-gate.ts) before anyone gets in.
 */
export async function signInWithSlack(formData: FormData) {
  const next = safeNextPath(formData.get("next")?.toString());
  if (isDemoMode() || isOpenAccess()) redirect(next);

  let origin: string;
  try {
    origin = await siteOrigin();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "sign-in origin missing");
    redirect("/login?error=site_url");
  }
  const supabase = await createUserSupabase();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: SLACK_PROVIDER,
    options: { redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}` },
  });
  if (error || !data.url) redirect("/login?error=oauth");
  redirect(data.url);
}
