import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";

describe("auth guards in Postgres (PGlite)", () => {
  let db: PGlite;
  const admin = PLACEHOLDER_OWNER_EMAILS[0]!;
  const member = "maya.cohen@example.com";
  const one = async <T>(sql: string) => (await db.query<T>(sql)).rows[0] as T;

  beforeAll(async () => {
    db = await createDatabase({ seed: true });
  }, 60_000);
  afterAll(async () => db?.close());

  describe("Slack sign-in: only a Slack sign-in from our workspace counts (20261213000100)", () => {
    const who = "select public.auth_email() as e, public.is_admin() as a, public.is_member() as m";

    it("an allowlisted email signed up another way is neither admin nor member", async () => {
      await actAs(db, admin, { provider: "email" });
      expect(await one(who)).toEqual({ e: null, a: false, m: false });
      expect((await db.query("select id from public.people limit 1")).rows).toHaveLength(0);
    });

    it("a Google sign-in no longer counts, for an owner or a teammate", async () => {
      await actAs(db, admin, { provider: "google" });
      expect(await one(who)).toEqual({ e: null, a: false, m: false });
      await actAs(db, member, { provider: "google" });
      expect(await one(who)).toEqual({ e: null, a: false, m: false });
      expect((await db.query("select id from public.people limit 1")).rows).toHaveLength(0);
    });

    it("a Slack sign-in does: an owner is admin, a teammate is a member", async () => {
      await actAs(db, admin);
      expect(await one(who)).toEqual({ e: admin, a: true, m: true });
      await actAs(db, member);
      expect(await one(who)).toEqual({ e: member, a: false, m: true });
      expect((await db.query("select id from public.people")).rows.length).toBeGreaterThan(0);
    });

    it("an email Slack didn't verify, an unconfirmed account, or a Slack email that isn't the account's doesn't", async () => {
      await actAs(db, member, { emailVerified: false });
      expect(await one(who)).toEqual({ e: null, a: false, m: false });
      await actAs(db, member, { confirmed: false });
      expect(await one(who)).toEqual({ e: null, a: false, m: false });
      await actAs(db, member, { identityEmail: "someone.else@example.com" });
      expect(await one(who)).toEqual({ e: null, a: false, m: false });
      // Case doesn't matter.
      await actAs(db, member, { identityEmail: member.toUpperCase() });
      expect(await one(who)).toEqual({ e: member, a: false, m: true });
    });

    it("a sign-in from another workspace than the teammate's saved one doesn't; the right one does", async () => {
      await actAsSuperuser(db);
      await db.query("update public.people set slack_team_id = 'T0KUDOS' where email = $1", [member]);
      try {
        await actAs(db, member, { teamId: "T0OTHER" });
        expect(await one(who)).toEqual({ e: null, a: false, m: false });
        await actAs(db, member, { teamId: null });
        expect(await one(who)).toEqual({ e: null, a: false, m: false });
        await actAs(db, member, { teamId: "T0KUDOS" });
        expect(await one(who)).toEqual({ e: member, a: false, m: true });
      } finally {
        await actAsSuperuser(db);
        await db.query("update public.people set slack_team_id = null where email = $1", [member]);
      }
    });

    it("only a counted teammate on the team: not an owner off the team, someone who left, a guest, a bot, or a row with no workspace", async () => {
      // An owner with no row in the directory: the allowlist alone signs nobody in.
      await actAsSuperuser(db);
      await db.query("delete from public.people where lower(email) = lower($1)", [admin]);
      await actAs(db, admin, { synced: false });
      expect(await one(who)).toEqual({ e: null, a: false, m: false });
      expect((await db.query("select id from public.people limit 1")).rows).toHaveLength(0);
      await actAsSuperuser(db);
      await db.query(
        `insert into public.people (email, display_name, is_active, is_guest, is_bot, slack_team_id) values
          ('left.team@example.com', 'Left', false, false, false, 'T0KUDOS'),
          ('a.guest@example.com', 'Guest', true, true, false, 'T0KUDOS'),
          ('a.bot@example.com', 'Bot', true, false, true, 'T0KUDOS'),
          ('no.workspace@example.com', 'Unsynced', true, false, false, null)`,
      );
      try {
        for (const email of ["left.team@example.com", "a.guest@example.com", "a.bot@example.com", "no.workspace@example.com"]) {
          await actAs(db, email, { synced: false });
          expect(await one(who), email).toEqual({ e: null, a: false, m: false });
          expect((await db.query("select id from public.people limit 1")).rows, email).toHaveLength(0);
        }
      } finally {
        await actAsSuperuser(db);
        await db.query("delete from public.people where email in ('left.team@example.com', 'a.guest@example.com', 'a.bot@example.com', 'no.workspace@example.com')");
      }
    });

    it("matched by Slack user id: the directory's own email, even when it's out of date, and the roster reads see that row", async () => {
      await actAsSuperuser(db);
      const p = await one<{ id: string }>(
        "insert into public.people (slack_user_id, email, display_name, is_active, slack_team_id) values ('U0STALE', 'old.address@example.com', 'Stale', true, 'T0KUDOS') returning id",
      );
      try {
        // Slack now says new.address@…; the directory still has the old one.
        const account = await actAs(db, "new.address@example.com", { slackUserId: "U0STALE", synced: false, teamId: "T0KUDOS" });
        expect(await one(who)).toEqual({ e: "old.address@example.com", a: false, m: true });
        expect(await one("select public.my_person_id() as id")).toEqual({ id: p.id });
        // What rosterCandidates() asks, through RLS as this user.
        expect((await db.query("select id from public.people where slack_user_id = any($1::text[])", [["U0STALE"]])).rows).toEqual([{ id: p.id }]);
        // The same Slack id signed in to another workspace: nothing.
        await actAsSuperuser(db);
        await db.query(
          `update auth.identities set identity_data = jsonb_set(identity_data, '{custom_claims}', '{"https://slack.com/team_id":"T0OTHER"}') where provider_id = 'U0STALE'`,
        );
        await db.query("select set_config('request.jwt.claim.sub', $1, false)", [account]);
        await db.exec("set role authenticated");
        expect(await one(who)).toEqual({ e: null, a: false, m: false });
      } finally {
        await actAsSuperuser(db);
        await db.query("delete from public.people where id = $1", [p.id]);
      }
    });

    it("by email only a row no Slack user is linked to: a row of another Slack user with that email is not theirs", async () => {
      await actAsSuperuser(db);
      const p = await one<{ id: string }>(
        "insert into public.people (slack_user_id, email, display_name, is_active, slack_team_id) values ('U0OWNSIT', 'reused.address@example.com', 'Holder', true, 'T0KUDOS') returning id",
      );
      try {
        // Slack verified this address for a different Slack user (U0NEWCOMER) than the row's.
        await actAs(db, "reused.address@example.com", { slackUserId: "U0NEWCOMER", synced: false, teamId: "T0KUDOS" });
        expect(await one(who)).toEqual({ e: null, a: false, m: false });
        expect((await db.query("select id from public.people limit 1")).rows).toHaveLength(0);
        // The row's own Slack user is that teammate.
        await actAs(db, "reused.address@example.com", { slackUserId: "U0OWNSIT", synced: false, teamId: "T0KUDOS" });
        expect(await one(who)).toEqual({ e: "reused.address@example.com", a: false, m: true });
      } finally {
        await actAsSuperuser(db);
        await db.query("delete from public.people where id = $1", [p.id]);
      }
    });

    it("email_verified must be the JSON true Supabase writes (a string \"true\" doesn't count, as on the website)", async () => {
      const id = await actAs(db, member);
      expect(await one(who)).toEqual({ e: member, a: false, m: true });
      await actAsSuperuser(db);
      await db.query(`update auth.identities set identity_data = jsonb_set(identity_data, '{email_verified}', '"true"') where user_id = $1`, [id]);
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
      await db.exec("set role authenticated");
      expect(await one(who)).toEqual({ e: null, a: false, m: false });
    });

    it("two Slack sign-ins on one account, each matching a counted row: the lowest people.id (as the website's gate)", async () => {
      await actAsSuperuser(db);
      await db.query(
        `insert into public.people (id, slack_user_id, email, display_name, is_active, slack_team_id) values
          ('20000000-0000-4000-8000-000000000002', 'U0AAA', 'a.row@example.com', 'A', true, 'T0KUDOS'),
          ('20000000-0000-4000-8000-000000000001', 'U0BBB', 'b.row@example.com', 'B', true, 'T0KUDOS')`,
      );
      try {
        const account = await actAs(db, "shared.address@example.com", { slackUserId: "U0AAA", synced: false, teamId: "T0KUDOS" });
        await actAsSuperuser(db);
        await db.query(
          `insert into auth.identities (provider_id, user_id, identity_data, provider) values ('U0BBB', $1, $2, 'slack_oidc')`,
          [account, JSON.stringify({ sub: "U0BBB", email: "shared.address@example.com", email_verified: true, custom_claims: { "https://slack.com/team_id": "T0KUDOS" } })],
        );
        await db.query("select set_config('request.jwt.claim.sub', $1, false)", [account]);
        await db.exec("set role authenticated");
        expect(await one(who)).toEqual({ e: "b.row@example.com", a: false, m: true });
        expect(await one("select public.my_person_id() as id")).toEqual({ id: "20000000-0000-4000-8000-000000000001" });
      } finally {
        await actAsSuperuser(db);
        await db.query("delete from public.people where id in ('20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002')");
      }
    });

    it("the team is read from the identity Supabase Auth wrote, never from the user's own metadata", async () => {
      await actAsSuperuser(db);
      await db.query("update public.people set slack_team_id = 'T0KUDOS' where email = $1", [member]);
      try {
        const id = await actAs(db, member, { teamId: "T0OTHER" });
        await actAsSuperuser(db);
        await db.query(
          `update auth.users set raw_user_meta_data = '{"custom_claims":{"https://slack.com/team_id":"T0KUDOS"},"email_verified":true}'::jsonb where id = $1`,
          [id],
        );
        await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
        await db.exec("set role authenticated");
        expect(await one(who)).toEqual({ e: null, a: false, m: false });
      } finally {
        await actAsSuperuser(db);
        await db.query("update public.people set slack_team_id = null where email = $1", [member]);
      }
    });

    it("a Google identity linked next to the Slack one doesn't get in the way (Supabase links the same verified email)", async () => {
      const id = await actAs(db, member);
      await actAsSuperuser(db);
      await db.query("update auth.users set raw_app_meta_data = '{\"provider\":\"google\",\"providers\":[\"google\",\"slack_oidc\"]}'::jsonb where id = $1", [id]);
      await db.query("insert into auth.identities (provider_id, user_id, identity_data, provider) values ($1, $2, $3, 'google')", [
        `g-${id}`,
        id,
        JSON.stringify({ sub: `g-${id}`, email: member, email_verified: true }),
      ]);
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
      await db.exec("set role authenticated");
      expect(await one(who)).toEqual({ e: member, a: false, m: true });
    });

    it("keeps its definer rights, fixed search path and grants (never anon)", async () => {
      await actAsSuperuser(db);
      const fn = await one<{ definer: boolean; config: string[] | null; anon: boolean; authed: boolean; service: boolean }>(
        `select p.prosecdef as definer, p.proconfig as config,
           has_function_privilege('anon', p.oid, 'execute') as anon,
           has_function_privilege('authenticated', p.oid, 'execute') as authed,
           has_function_privilege('service_role', p.oid, 'execute') as service
         from pg_proc p where p.oid = 'public.auth_email()'::regprocedure`,
      );
      // service_role keeps what it always had (Supabase's default grant); this file grants authenticated only.
      expect(fn).toEqual({ definer: true, config: ['search_path=""'], anon: false, authed: true, service: true });
      await actAsAnon(db);
      await expect(db.query("select public.auth_email()")).rejects.toThrow(/permission denied/);
    });
  });

  describe("F18: points_config() answers members, admins and the service role only", () => {
    it("a member gets the settings", async () => {
      await actAs(db, member);
      expect((await db.query("select * from public.points_config()")).rows).toHaveLength(1);
    });

    it("an admin gets them", async () => {
      await actAs(db, admin);
      expect((await db.query("select * from public.points_config()")).rows).toHaveLength(1);
    });

    it("someone signed in but not in the directory gets nothing", async () => {
      await actAs(db, "stranger@example.com");
      expect((await db.query("select * from public.points_config()")).rows).toHaveLength(0);
    });

    it("the service role (Slack, server code) gets them", async () => {
      await actAsSuperuser(db);
      await db.exec("set role service_role");
      expect((await db.query("select * from public.points_config()")).rows).toHaveLength(1);
    });

    it("anonymous visitors can't call it", async () => {
      await actAsAnon(db);
      await expect(db.query("select * from public.points_config()")).rejects.toThrow(/permission denied/);
    });
  });
});
