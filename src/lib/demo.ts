/**
 * Demo mode serves the fake seed data from memory with a mocked signed-in user, so the UI can
 * be previewed and screenshotted without Supabase or Slack sign-in. It only works under `next dev`
 * (NODE_ENV=development) and never on Vercel; production builds always use real auth.
 */
export function isDemoMode(): boolean {
  return (
    process.env.NODE_ENV === "development" &&
    process.env.KUDOS_DEMO_MODE === "1" &&
    !process.env.VERCEL
  );
}

export const DEFAULT_DEMO_USER_EMAIL = "maya.cohen@example.com";

export function demoUserEmail(): string {
  return process.env.KUDOS_DEMO_USER_EMAIL?.trim() || DEFAULT_DEMO_USER_EMAIL;
}
