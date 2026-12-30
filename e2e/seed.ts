/**
 * The e2e seed, for the throwaway local Supabase only (never a migration, never a live database):
 * the fake seed (supabase/seed.sql), then the test teammates (TEST_USERS: a Supabase Auth user with
 * a Slack identity in the e2e workspace, a directory row and a role each), their starting points,
 * two prizes with known stock and four requests on fixed dates. Safe to run again.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import type pg from "pg";
import { AUTH_USER_IDS, E2E_KUDOS_CHANNEL, E2E_PRIZES, E2E_REDEMPTIONS, E2E_TEAM_ID, PERSON_IDS, SEED_PRIZES, STARTING_POINTS, TEST_USERS, type TestUserKey } from "./constants";
import { assertLocalUrl, resetDatabase, snapshotDatabase, snapshotState, STALE_SNAPSHOT_MESSAGE, withDb } from "./db";

const root = path.resolve(import.meta.dirname, "..");
const SEEDED_AT = "2026-11-01T09:00:00+02:00";
const SEED_ACTOR = "e2e-seed@example.com";

const users = Object.entries(TEST_USERS) as [TestUserKey, (typeof TEST_USERS)[TestUserKey]][];

/** The Supabase Auth user for each test teammate (made through the local Auth admin API; kept if there). */
async function ensureAuthUsers(auth: pg.Client): Promise<Record<TestUserKey, string>> {
  const url = assertLocalUrl("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL);
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set (the local Supabase's service role key, from `npx supabase status`).");
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const ids = {} as Record<TestUserKey, string>;
  for (const [who, user] of users) {
    const found = await auth.query<{ id: string }>("select id from auth.users where lower(email) = $1", [user.email]);
    if (found.rows[0]) {
      ids[who] = found.rows[0].id;
      continue;
    }
    const made = await admin.auth.admin.createUser({ id: AUTH_USER_IDS[who], email: user.email, email_confirm: true, user_metadata: { name: user.name } });
    if (made.error || !made.data.user) throw new Error(`Couldn't make the test user ${user.email}: ${made.error?.message ?? "no user"}`);
    ids[who] = made.data.user.id;
  }
  return ids;
}

/** Sign in with Slack's identity, as Supabase Auth saves it (what the Kudos gate and auth_email() read). */
async function ensureSlackIdentities(auth: pg.Client, authIds: Record<TestUserKey, string>): Promise<void> {
  for (const [who, user] of users) {
    const data = {
      sub: user.slackUserId,
      email: user.email,
      email_verified: true,
      name: user.name,
      custom_claims: { "https://slack.com/team_id": E2E_TEAM_ID, "https://slack.com/user_id": user.slackUserId },
    };
    await auth.query(
      `insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
       values ($1, $2, $3::jsonb, 'slack_oidc', now(), now(), now())
       on conflict (provider_id, provider) do update set user_id = excluded.user_id, identity_data = excluded.identity_data`,
      [user.slackUserId, authIds[who], JSON.stringify(data)],
    );
  }
}

const sql = String.raw;

/** The directory, roles, settings, prizes, points and requests of the e2e run. */
function e2eDataSql(): string {
  const people = users
    .map(([who, u]) => `('${PERSON_IDS[who]}', '${u.email}', '${u.name}', '${u.name}', 'E2E test teammate', '${u.slackUserId}', '${E2E_TEAM_ID}', true, false, false)`)
    .join(",\n  ");
  const roles = users.map(([who, u]) => `('${PERSON_IDS[who]}', '${u.role}')`).join(",\n  ");
  const starting = users
    .filter(([who]) => STARTING_POINTS[who] > 0)
    .map(([who], i) => `('e2e0d000-0000-4000-8000-${String(i + 1).padStart(12, "0")}', 'adjust', '${PERSON_IDS[who]}', ${STARTING_POINTS[who]}, null, 'E2E: starting balance', '${SEED_ACTOR}', '${SEEDED_AT}')`)
    .join(",\n  ");
  const r = E2E_REDEMPTIONS;
  const p = SEED_PRIZES;
  const at = (iso: string) => `'${iso}'::timestamptz`;
  return sql`
begin;

-- Kudos posts to a (fake) channel; points on, monthly allowance of 100, manual approvals (the defaults, said out loud).
update public.settings
   set kudos_channel_id = '${E2E_KUDOS_CHANNEL}', points_enabled = true, monthly_allowance = 100, allowance_period = 'monthly',
       giving_mode = 'everyone', redemption_approval_mode = 'manual'
 where id;

-- The migrations' published gifts link to real stores. Without the links, the daily price check (which some
-- specs run) has nowhere to go: no browser test ever reaches a store.
update public.prize_sourcing set buy_url = null where seed_key is not null;

insert into public.people (id, email, display_name, real_name, title, slack_user_id, slack_team_id, is_active, is_guest, is_bot) values
  ${people}
on conflict (id) do update set email = excluded.email, display_name = excluded.display_name, real_name = excluded.real_name,
  slack_user_id = excluded.slack_user_id, slack_team_id = excluded.slack_team_id, is_active = true, is_guest = false, is_bot = false;

insert into public.people_giving_settings (person_id, role) values
  ${roles}
on conflict (person_id) do update set role = excluded.role;

insert into public.points_ledger (id, kind, person_id, amount, kudos_id, reason, created_by, created_at) values
  ${starting}
on conflict (id) do nothing;

insert into public.prizes (id, type, category, name, description, brand, point_cost, stock, is_published, is_archived, is_example, sort_order) values
  ('${E2E_PRIZES.plant.id}', 'custom', 'experiences', '${E2E_PRIZES.plant.name}', 'A small plant for your desk. Test reward for the browser tests.', null, ${E2E_PRIZES.plant.points}, ${E2E_PRIZES.plant.stock}, true, false, false, 100),
  ('${E2E_PRIZES.tickets.id}', 'custom', 'experiences', '${E2E_PRIZES.tickets.name}', 'Two tickets to a local show. Test reward for the browser tests (one left).', null, ${E2E_PRIZES.tickets.points}, ${E2E_PRIZES.tickets.stock}, true, false, false, 101)
on conflict (id) do nothing;

insert into public.redemptions (id, person_id, prize_id, denomination_id, variant_id, prize_name, option_label, points, stock_reserved, status,
  ship_name, ship_line1, ship_city, ship_region, ship_postal_code, ship_country, provider, requested_at, approved_at, updated_at) values
  ('${r.lunchRequested.id}', '${PERSON_IDS.receiver}', '${p.teamLunch.id}', null, null, '${p.teamLunch.name}', null, ${r.lunchRequested.points}, false, 'requested',
    null, null, null, null, null, null, 'manual', ${at(r.lunchRequested.requestedAt)}, null, ${at(r.lunchRequested.requestedAt)}),
  ('${r.coffeeRequested.id}', '${PERSON_IDS.member}', '${p.coffeeCard.id}', '${p.coffeeCard.ten}', null, '${p.coffeeCard.name}', '$10', ${r.coffeeRequested.points}, false, 'requested',
    null, null, null, null, null, null, 'manual', ${at(r.coffeeRequested.requestedAt)}, null, ${at(r.coffeeRequested.requestedAt)}),
  ('${r.donationApproved.id}', '${PERSON_IDS.receiver}', '${p.donation.id}', null, null, '${p.donation.name}', null, ${r.donationApproved.points}, false, 'approved',
    null, null, null, null, null, null, 'manual', ${at(r.donationApproved.requestedAt)}, ${at(r.donationApproved.requestedAt)} + interval '1 hour', ${at(r.donationApproved.requestedAt)} + interval '1 hour'),
  ('${r.shirtApproved.id}', '${PERSON_IDS.member}', '${p.teeShirt.id}', null, '${p.teeShirt.smallNavy}', '${p.teeShirt.name}', 'S · Navy', ${r.shirtApproved.points}, true, 'approved',
    'E2E Member', '1 Example Street', 'Sampletown', 'Example Region', '00001', 'Example Country', 'manual', ${at(r.shirtApproved.requestedAt)}, ${at(r.shirtApproved.requestedAt)} + interval '1 hour', ${at(r.shirtApproved.requestedAt)} + interval '1 hour')
on conflict (id) do nothing;

-- The fake seed dates its requests relative to today. Noa's approved team lunch is one of the
-- overview's five oldest, so it gets a fixed date too (after the e2e requests', so the order holds).
update public.redemptions
   set requested_at = '2026-12-05T09:00:00+02:00', approved_at = '2026-12-05T10:00:00+02:00', updated_at = '2026-12-05T10:00:00+02:00'
 where id = '80000000-0000-4000-8000-000000000003';

-- Each request holds its points (as the request functions do).
insert into public.points_ledger (id, kind, person_id, amount, redemption_id, created_at) values
  ('e2e0d000-0000-4000-8000-000000000101', 'hold', '${PERSON_IDS.receiver}', ${r.lunchRequested.points}, '${r.lunchRequested.id}', ${at(r.lunchRequested.requestedAt)}),
  ('e2e0d000-0000-4000-8000-000000000102', 'hold', '${PERSON_IDS.member}', ${r.coffeeRequested.points}, '${r.coffeeRequested.id}', ${at(r.coffeeRequested.requestedAt)}),
  ('e2e0d000-0000-4000-8000-000000000103', 'hold', '${PERSON_IDS.receiver}', ${r.donationApproved.points}, '${r.donationApproved.id}', ${at(r.donationApproved.requestedAt)}),
  ('e2e0d000-0000-4000-8000-000000000104', 'hold', '${PERSON_IDS.member}', ${r.shirtApproved.points}, '${r.shirtApproved.id}', ${at(r.shirtApproved.requestedAt)})
on conflict (id) do nothing;

commit;
`;
}

/** Seeds the local database for the e2e run (everything above). */
export async function seedDatabase(): Promise<void> {
  // The fake seed: every insert is "on conflict do nothing", so loading it again is harmless.
  await withDb((client) => client.query(readFileSync(path.join(root, "supabase", "seed.sql"), "utf8")));
  // Supabase Auth's tables, as their owner (the role Supabase Auth itself uses).
  await withDb(async (auth) => {
    const authIds = await ensureAuthUsers(auth);
    await ensureSlackIdentities(auth, authIds);
  }, "supabase_auth_admin");
  await withDb((client) => client.query(e2eDataSql()));
}

/**
 * The seed, then the snapshot every test starts from. On a database an earlier run used, its
 * snapshot is restored first: the seed only adds what's missing ("on conflict do nothing"), so the
 * last run's leftovers (stock used up, a request approved) would otherwise become the new start.
 * When the schema changed since that snapshot it stops and says to reset the local database.
 */
export async function freshSeed(): Promise<void> {
  const state = await withDb(snapshotState);
  if (state === "stale") throw new Error(STALE_SNAPSHOT_MESSAGE);
  if (state === "ok") await resetDatabase();
  await seedDatabase();
  await snapshotDatabase();
}
