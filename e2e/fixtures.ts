/**
 * What every spec shares: the database put back to the seed before each test, the fake Slack API's
 * calls forgotten, test sign-in, and small reads of the local database for the assertions.
 */
import { test as base, expect, type Cookie, type Page } from "@playwright/test";
import { TEST_SECRET_HEADER } from "../src/lib/test-mode";
import { FAKE_GOOGLE_URL, FAKE_SLACK_URL, PERSON_IDS, TEST_USERS, type TestUserKey } from "./constants";
import { query, resetDatabase } from "./db";
import type { FakeSlackCall } from "./fake-slack";

export function testSecret(): string {
  const secret = process.env.KUDOS_TEST_AUTH_SECRET;
  if (!secret) throw new Error("KUDOS_TEST_AUTH_SECRET is not set (playwright.config.ts makes one per run).");
  return secret;
}

/** Each test teammate's session cookies, made once per worker (the reset never touches sessions). */
const sessions = new Map<TestUserKey, Cookie[]>();

/**
 * Signs `who` in through test sign-in: a real Supabase session for that seeded teammate, kept in
 * this page's browser context (the Kudos gate, row level security and the role checks still apply).
 * The first sign-in per teammate goes through the route; later tests reuse its cookies, which keeps
 * the run under Supabase Auth's limit on sign-in verifications.
 */
export async function signIn(page: Page, who: TestUserKey): Promise<void> {
  const saved = sessions.get(who);
  if (saved) {
    await page.context().addCookies(saved);
    return;
  }
  const response = await page.request.post("/api/test-auth/sign-in", { headers: { [TEST_SECRET_HEADER]: testSecret() }, data: { user: who } });
  expect(response.status(), `test sign-in as ${who}: ${await response.text()}`).toBe(200);
  sessions.set(who, (await page.context().cookies()).filter((c) => c.name.startsWith("sb-")));
}

export const test = base.extend<{ fresh: void }>({
  // Before every test: the seeded database back, the fake Slack API's memory cleared.
  fresh: [
    async ({}, use) => {
      await resetDatabase();
      await fetch(`${FAKE_SLACK_URL}/__reset`, { method: "POST" });
      await fetch(`${FAKE_GOOGLE_URL}/__reset`, { method: "POST" });
      await use();
    },
    { auto: true },
  ],
});

export { expect };

/** What the fake Slack API was asked to do since the test started. */
export async function slackCalls(method?: string): Promise<FakeSlackCall[]> {
  const all = (await (await fetch(`${FAKE_SLACK_URL}/__calls`)).json()) as FakeSlackCall[];
  return method ? all.filter((c) => c.method === method) : all;
}

/** The next Slack message to this teammate is refused. */
export async function failNextDm(who: TestUserKey): Promise<void> {
  await fetch(`${FAKE_SLACK_URL}/__fail`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ channel: TEST_USERS[who].slackUserId }) });
}

/** A person's points as the database derives them from the ledger (points_balances()). */
export async function balanceOf(who: TestUserKey): Promise<{ earned: number; held: number; spent: number; available: number }> {
  const rows = await query<{ earned: number; held: number; spent: number; available: number }>("select earned, held, spent, available from public.points_balances() where person_id = $1", [PERSON_IDS[who]]);
  return rows[0] ?? { earned: 0, held: 0, spent: 0, available: 0 };
}

/** A custom prize's stock now. */
export async function stockOf(prizeId: string): Promise<number | null> {
  const rows = await query<{ stock: number | null }>("select stock from public.prizes where id = $1", [prizeId]);
  return rows[0]?.stock ?? null;
}

/** Someone's requests for a prize. */
export async function redemptionsFor(who: TestUserKey, prizeId: string): Promise<{ id: string; status: string; points: number }[]> {
  return query("select id, status, points from public.redemptions where person_id = $1 and prize_id = $2 order by requested_at", [PERSON_IDS[who], prizeId]);
}

/** The ledger rows of one request, by kind. */
export async function ledgerFor(redemptionId: string): Promise<Record<string, number>> {
  const rows = await query<{ kind: string; n: number }>("select kind, count(*)::int as n from public.points_ledger where redemption_id = $1 group by kind", [redemptionId]);
  return Object.fromEntries(rows.map((r) => [r.kind, r.n]));
}

export const nameOf = (who: TestUserKey) => TEST_USERS[who].name;
