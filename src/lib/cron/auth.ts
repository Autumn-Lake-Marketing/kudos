import { timingSafeEqual } from "node:crypto";

/**
 * Vercel Cron sends `Authorization: Bearer $CRON_SECRET` when the CRON_SECRET env var is set.
 * Anything else (including a missing secret) is refused.
 */
export function isAuthorizedCronRequest(request: Request, secret: string | undefined = process.env.CRON_SECRET): boolean {
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function unauthorizedCron(): Response {
  return new Response("Unauthorized", { status: 401 });
}
