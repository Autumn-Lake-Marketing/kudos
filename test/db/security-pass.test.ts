import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";

/**
 * The security pass (20261209000100_kudos_security_pass.sql): a fixed search_path on the 28
 * SECURITY DEFINER functions the Supabase advisor lists for `authenticated`, kudos_cancel_redemption()
 * locked to the service role, the other 27 kept for signed-in users (each refuses on its own),
 * and an index on each of 13 Kudos foreign keys. Decisions: SECURITY-PASS-TODOS.md.
 */

const MIGRATIONS = readMigrations();
const FILE = "20261209000100_kudos_security_pass.sql";
const MIGRATION = MIGRATIONS.find((m) => m.file === FILE)!;
const OLD_CANCEL = MIGRATIONS.find((m) => m.file === "20261119000200_kudos_cancel_redemption.sql")!;

const NOWHERE = "00000000-0000-4000-8000-00000000dead";
const TOKEN = "a".repeat(43);

/**
 * The 28, with a call that reaches each one's own checks. `kind`: locked = service role only;
 * admin / super = refuses anyone but an admin / a super admin (or the service role); own = acts
 * only for the signed-in counted teammate; read = answers members, admins and the service role
 * only; rls = used by row level security policies, answers only about the caller.
 */
type Kind = "locked" | "admin" | "super" | "own" | "read" | "rls";
const FUNCTIONS: { sig: string; call: string; kind: Kind }[] = [
  { sig: "kudos_cancel_redemption(uuid)", call: `select public.kudos_cancel_redemption('${NOWHERE}')`, kind: "locked" },
  { sig: "kudos_challenge_visible(uuid)", call: `select public.kudos_challenge_visible('${NOWHERE}')`, kind: "rls" },
  { sig: "kudos_clear_my_birthday()", call: "select public.kudos_clear_my_birthday()", kind: "own" },
  { sig: "kudos_close_survey_round(uuid)", call: `select public.kudos_close_survey_round('${NOWHERE}')`, kind: "admin" },
  { sig: "kudos_delete_group(uuid)", call: `select public.kudos_delete_group('${NOWHERE}')`, kind: "admin" },
  { sig: "kudos_delete_segment(uuid)", call: `select public.kudos_delete_segment('${NOWHERE}')`, kind: "admin" },
  { sig: "kudos_my_celebrations()", call: "select * from public.kudos_my_celebrations()", kind: "own" },
  { sig: "kudos_rotate_qr_code(uuid, text)", call: `select public.kudos_rotate_qr_code('${NOWHERE}', '${TOKEN}')`, kind: "admin" },
  { sig: "kudos_save_award(uuid, jsonb)", call: "select public.kudos_save_award(null, '{}'::jsonb)", kind: "super" },
  { sig: "kudos_save_challenge(uuid, jsonb)", call: "select public.kudos_save_challenge(null, '{}'::jsonb)", kind: "admin" },
  { sig: "kudos_save_group(uuid, jsonb)", call: "select public.kudos_save_group(null, '{}'::jsonb)", kind: "admin" },
  { sig: "kudos_save_qr_code(uuid, jsonb)", call: "select public.kudos_save_qr_code(null, '{}'::jsonb)", kind: "admin" },
  { sig: "kudos_save_segment(uuid, jsonb)", call: "select public.kudos_save_segment(null, '{}'::jsonb)", kind: "admin" },
  { sig: "kudos_save_survey(uuid, jsonb)", call: "select public.kudos_save_survey(null, '{}'::jsonb)", kind: "admin" },
  { sig: "kudos_set_award_state(uuid, text)", call: `select public.kudos_set_award_state('${NOWHERE}', 'archive')`, kind: "super" },
  { sig: "kudos_set_challenge_status(uuid, text)", call: `select public.kudos_set_challenge_status('${NOWHERE}', 'live')`, kind: "admin" },
  { sig: "kudos_set_my_birthday(integer, integer)", call: "select public.kudos_set_my_birthday(3, 14)", kind: "own" },
  { sig: "kudos_set_my_celebration_prefs(boolean, boolean)", call: "select public.kudos_set_my_celebration_prefs(true, true)", kind: "own" },
  { sig: "kudos_set_qr_code_active(uuid, boolean)", call: `select public.kudos_set_qr_code_active('${NOWHERE}', true)`, kind: "admin" },
  { sig: "kudos_set_survey_status(uuid, text)", call: `select public.kudos_set_survey_status('${NOWHERE}', 'live')`, kind: "admin" },
  { sig: "kudos_survey_invited(uuid)", call: `select public.kudos_survey_invited('${NOWHERE}')`, kind: "rls" },
  { sig: "kudos_survey_results(uuid)", call: `select public.kudos_survey_results('${NOWHERE}')`, kind: "admin" },
  { sig: "kudos_survey_round_invited(uuid)", call: `select public.kudos_survey_round_invited('${NOWHERE}')`, kind: "rls" },
  { sig: "kudos_surveys_config()", call: "select * from public.kudos_surveys_config()", kind: "read" },
  { sig: "kudos_visitor_recognitions(uuid, integer)", call: "select * from public.kudos_visitor_recognitions(null, 5)", kind: "read" },
  { sig: "my_person_id()", call: "select public.my_person_id()", kind: "rls" },
  { sig: "points_config()", call: "select * from public.points_config()", kind: "read" },
  { sig: "points_leaderboard(timestamptz, timestamptz, integer)", call: "select * from public.points_leaderboard(null, null, 5)", kind: "read" },
];
const name = (sig: string) => sig.slice(0, sig.indexOf("("));
/** The argument types as Postgres spells them (regprocedure). */
const pgArgs = (sig: string) => sig.slice(sig.indexOf("(") + 1, -1).replace(/timestamptz/g, "timestamp with time zone").replace(/, /g, ",");
const KEPT = FUNCTIONS.filter((f) => f.kind !== "locked");

/** The 13 foreign keys the advisor found with no index: table, column. */
const FK_INDEXES: [string, string][] = [
  ["kudos", "type_id"],
  ["kudos", "value_id"],
  ["kudos_award_grants", "giver_id"],
  ["kudos_challenge_claims", "reviewed_by_person_id"],
  ["kudos_export_log", "admin_id"],
  ["kudos_external_recognitions", "giver_id"],
  ["kudos_external_recognitions", "kudos_id"],
  ["kudos_external_recognitions", "moderated_by_person_id"],
  ["kudos_reminder_dms", "person_id"],
  ["kudos_survey_audience", "person_id"],
  ["kudos_survey_responses", "person_id"],
  ["kudos_survey_rounds", "person_id"],
  ["points_ledger", "kudos_id"],
];
/** Tables this repo's migrations own and the pass may touch (the project is shared). */
const KUDOS_TABLE = /^(kudos|kudos_\w+|points_ledger)$/;

describe("security pass migration (static)", () => {
  const sql = stripComments(MIGRATION?.sql ?? "");

  it("is the one new migration, right after the celebrations and export one (then only the Slack sign-in, Rewards store and kudos types ones)", () => {
    expect(MIGRATION).toBeDefined();
    expect(MIGRATIONS.at(-14)!.file).toBe(FILE);
    expect(MIGRATIONS.at(-15)!.file).toBe("20261201000300_kudos_celebrations_export.sql");
    expect(MIGRATIONS.at(-13)!.file).toBe("20261213000100_kudos_slack_signin.sql");
    // Then the Rewards store build's featured flag (one column on public.prizes).
    expect(MIGRATIONS.at(-12)!.file).toBe("20261215000100_kudos_rewards_featured.sql");
    // Then the kudos types and GIFs build's.
    expect(MIGRATIONS.at(-11)!.file).toBe("20261216000100_kudos_types_messages_gifs.sql");
    // Then the admin layout build's (the Rewards manager role, request notifications).
    expect(MIGRATIONS.at(-10)!.file).toBe("20261217000100_kudos_rewards_manager.sql");
    // Then the Kudos Coach connector build's.
    expect(MIGRATIONS.at(-9)!.file).toBe("20261218000100_kudos_coach_connector.sql");
    // Then the scheduled announcements and holiday sets build's.
    expect(MIGRATIONS.at(-8)!.file).toBe("20261220000100_kudos_scheduled_announcements.sql");
    // Then the V1 launch hardening one (policies rewritten with the same conditions, new columns).
    expect(MIGRATIONS.at(-7)!.file).toBe("20261221000100_kudos_v1_launch_hardening.sql");
    // Then the order tracking build's.
    expect(MIGRATIONS.at(-6)!.file).toBe("20261228000100_kudos_order_tracking.sql");
    // Then the store upgrade build's two (product types, more starter shelf gifts).
    expect(MIGRATIONS.at(-5)!.file).toBe("20261229000100_kudos_product_types.sql");
    expect(MIGRATIONS.at(-4)!.file).toBe("20261229000200_kudos_starter_shelf_more.sql");
    expect(MIGRATIONS).toHaveLength(52);
  });

  it("changes no rows and no function bodies, and drops nothing", () => {
    expect(sql).not.toMatch(/\b(insert\s+into|update\s+public\.|delete\s+from|truncate)\b/i);
    expect(sql).not.toMatch(/\bcreate\s+(or\s+replace\s+)?function\b/i);
    expect(sql).not.toMatch(/\bdrop\s+/i);
    expect(sql).not.toMatch(/\balter\s+table\b/i);
    expect(sql).not.toMatch(/\bsecurity\s+(invoker|definer)\b/i);
    expect(sql).not.toMatch(/\bcreate\s+(table|policy|trigger)\b/i);
  });

  it("touches only the 28 functions and Kudos tables", () => {
    const named = [...sql.matchAll(/\bfunction\s+public\.(\w+)\(/gi)].map((m) => m[1]!);
    expect(new Set(named)).toEqual(new Set(FUNCTIONS.map((f) => name(f.sig))));
    const tables = [...sql.matchAll(/\bon\s+public\.(\w+)\s*\(/gi)].map((m) => m[1]!);
    expect(tables.length).toBe(13);
    for (const t of tables) expect(t).toMatch(KUDOS_TABLE);
  });

  it("sets search_path = public, pg_temp once on each of the 28, by its exact signature", () => {
    for (const f of FUNCTIONS) {
      const re = new RegExp(`alter\\s+function\\s+public\\.${name(f.sig)}\\(([^)]*)\\)\\s+set\\s+search_path\\s*=\\s*public,\\s*pg_temp;`, "gi");
      const found = [...sql.matchAll(re)];
      expect(found, f.sig).toHaveLength(1);
      expect(found[0]![1], f.sig).toBe(f.sig.slice(f.sig.indexOf("(") + 1, -1));
    }
    expect([...sql.matchAll(/set\s+search_path/gi)]).toHaveLength(28);
  });

  it("states every grant with its signature: the locked one for the service role only, the 27 never for public or anon", () => {
    const sig = (f: string) => f.replace(/[()]/g, "\\$&");
    expect(sql).toMatch(new RegExp(`revoke\\s+execute\\s+on\\s+function\\s+public\\.${sig("kudos_cancel_redemption(uuid)")}\\s+from\\s+public,\\s*anon,\\s*authenticated;`, "i"));
    expect(sql).toMatch(new RegExp(`grant\\s+execute\\s+on\\s+function\\s+public\\.${sig("kudos_cancel_redemption(uuid)")}\\s+to\\s+service_role;`, "i"));
    for (const f of KEPT) {
      expect(sql, f.sig).toMatch(new RegExp(`revoke\\s+execute\\s+on\\s+function\\s+public\\.${sig(f.sig)}\\s+from\\s+public,\\s*anon;`, "i"));
      expect(sql, f.sig).toMatch(new RegExp(`grant\\s+execute\\s+on\\s+function\\s+public\\.${sig(f.sig)}\\s+to\\s+authenticated,\\s*service_role;`, "i"));
    }
    expect([...sql.matchAll(/\bgrant\s+execute\b/gi)]).toHaveLength(28);
    expect(sql).not.toMatch(/\bgrant\b[^;]*\banon\b/i);
  });

  it("adds the 13 indexes with create index if not exists, named <table>_<column>_idx", () => {
    const made = [...sql.matchAll(/create\s+index\s+if\s+not\s+exists\s+(\w+)\s+on\s+public\.(\w+)\s*\((\w+)\);/gi)].map((m) => [m[1]!, m[2]!, m[3]!]);
    expect(made).toEqual(FK_INDEXES.map(([t, c]) => [`${t}_${c}_idx`, t, c]));
    expect([...sql.matchAll(/create\s+(unique\s+)?index/gi)]).toHaveLength(13);
  });
});

describe("security pass in Postgres (PGlite)", () => {
  let db: PGlite;
  const P = (n: number) => `78000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
  const MEMBER = P(1);
  const OTHER = P(2);
  const HEAD = P(3); // admin role
  const BOSS = P(4); // super admin role
  const GUEST = P(5);
  const OWNER_ID = P(6);
  const PRIZE = "78100000-0000-4000-8000-000000000001";
  const EMAIL: Record<string, string> = {
    [MEMBER]: "mia.member@example.com",
    [OTHER]: "oz.other@example.com",
    [HEAD]: "hal.head@example.com",
    [BOSS]: "bea.boss@example.com",
    [GUEST]: "gil.guest@example.com",
  };
  const OWNER = PLACEHOLDER_OWNER_EMAILS[0]!;

  const rows = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows;
  const one = async <T>(text: string, params: unknown[] = []) => (await rows<T>(text, params))[0] as T;
  const asService = async () => {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
  };
  /** The error a call raises, or null when it runs. */
  const errorOf = async (text: string, params: unknown[] = []): Promise<string | null> => {
    try {
      await db.query(text, params);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  };
  const PERMISSION = /permission denied for function/;
  const ROLE_REFUSAL = /Only (Kudos admins|super admins)/;

  /** proconfig, ACL and definer flag of the 28, and every index on a Kudos table. */
  async function snapshot() {
    await actAsSuperuser(db);
    const fns = await rows<{ fn: string; cfg: string[] | null; acl: string | null; definer: boolean }>(
      `select regexp_replace(p.oid::regprocedure::text, '^public\\.', '') as fn, p.proconfig as cfg,
              array_to_string(p.proacl, ',') as acl, p.prosecdef as definer
       from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any($1) order by 1`,
      [FUNCTIONS.map((f) => name(f.sig))],
    );
    const idx = await rows<{ indexname: string; indexdef: string }>(
      "select indexname, indexdef from pg_indexes where schemaname = 'public' and (tablename = 'kudos' or tablename like 'kudos\\_%' or tablename = 'points_ledger') order by 1",
    );
    return { fns, idx };
  }

  beforeAll(async () => {
    db = await createDatabase();
    await db.query(
      `insert into public.people (id, email, display_name, is_active, is_guest, is_bot) values
        ($1, $6, 'Mia', true, false, false), ($2, $7, 'Oz', true, false, false), ($3, $8, 'Hal', true, false, false),
        ($4, $9, 'Bea', true, false, false), ($5, $10, 'Gil', true, true, false)`,
      [MEMBER, OTHER, HEAD, BOSS, GUEST, EMAIL[MEMBER], EMAIL[OTHER], EMAIL[HEAD], EMAIL[BOSS], EMAIL[GUEST]],
    );
    await db.query("insert into public.people (id, email, display_name, is_active) values ($1, $2, 'Owner', true)", [OWNER_ID, OWNER]);
    await db.query("insert into public.people_giving_settings (person_id, role) values ($1, 'admin'), ($2, 'super_admin')", [HEAD, BOSS]);
    await db.query(
      "insert into public.prizes (id, type, category, name, point_cost, stock, is_published, questions) values ($1, 'custom', 'experiences', 'Team lunch', 100, 10, true, '[]')",
      [PRIZE],
    );
    await db.exec("update public.settings set points_enabled = true, leaderboard_enabled = true, surveys_enabled = true");
    await asService();
    await db.query("select public.adjust_points($1, 1000, 'test credit', $2)", [MEMBER, OWNER]);
  }, 60_000);

  afterAll(async () => db?.close());

  beforeEach(async () => {
    await actAsSuperuser(db);
    await db.exec("delete from public.celebrations; delete from public.kudos_celebration_prefs");
  });

  describe("the catalog", () => {
    it("all 28 are still SECURITY DEFINER with search_path = public, pg_temp (one function each, no overloads)", async () => {
      const { fns } = await snapshot();
      expect(fns.map((f) => f.fn).sort()).toEqual(FUNCTIONS.map((f) => `${name(f.sig)}(${pgArgs(f.sig)})`).sort());
      for (const f of fns) {
        expect(f.definer, f.fn).toBe(true);
        expect(f.cfg, f.fn).toEqual(["search_path=public, pg_temp"]);
      }
    });

    it("every SECURITY DEFINER function in public has a fixed search_path", async () => {
      await actAsSuperuser(db);
      const open = await rows<{ proname: string }>(
        `select p.proname from pg_proc p
         where p.pronamespace = 'public'::regnamespace and p.prosecdef
           and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`,
      );
      expect(open).toEqual([]);
    });

    it("execute rights: anon none; authenticated all but kudos_cancel_redemption; the service role all 28", async () => {
      await actAsSuperuser(db);
      for (const f of FUNCTIONS) {
        const r = await one<{ anon: boolean; authed: boolean; service: boolean; everyone: boolean }>(
          `select has_function_privilege('anon', $1, 'execute') as anon, has_function_privilege('authenticated', $1, 'execute') as authed,
                  has_function_privilege('service_role', $1, 'execute') as service,
                  exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = $1::regprocedure and a.grantee = 0) as everyone`,
          [`public.${f.sig}`],
        );
        expect(r, f.sig).toEqual({ anon: false, authed: f.kind !== "locked", service: true, everyone: false });
      }
    });
  });

  describe("anon", () => {
    it("can't call any of the 28", async () => {
      for (const f of FUNCTIONS) {
        await actAsAnon(db);
        expect(await errorOf(f.call), f.sig).toMatch(PERMISSION);
      }
    });
  });

  describe("a member's own session", () => {
    it("can't execute kudos_cancel_redemption() at all, not even for their own request", async () => {
      await asService();
      const { r } = await one<{ r: { redemption: { id: string } } }>("select public.kudos_request_redemption($1, $2, null, null, null, $3, null, null) as r", [MEMBER, PRIZE, "security-pass-key-0001"]);
      await actAs(db, EMAIL[MEMBER]!);
      expect(await errorOf("select public.kudos_cancel_redemption($1)", [r.redemption.id])).toMatch(PERMISSION);
      await actAsSuperuser(db);
      expect((await one<{ status: string }>("select status from public.redemptions where id = $1", [r.redemption.id])).status).toBe("requested");
      // Nor can an admin's or an owner's session.
      for (const email of [EMAIL[HEAD]!, EMAIL[BOSS]!, OWNER]) {
        await actAs(db, email);
        expect(await errorOf("select public.kudos_cancel_redemption($1)", [r.redemption.id]), email).toMatch(PERMISSION);
      }
      await asService();
      await db.query("select public.kudos_cancel_redemption_for($1, $2)", [r.redemption.id, MEMBER]);
    });

    it("is refused by every admin-only function, and nothing is written", async () => {
      const counts = async () => {
        await actAsSuperuser(db);
        return one(
          `select (select count(*) from public.kudos_groups) g, (select count(*) from public.kudos_analytics_segments) s,
                  (select count(*) from public.kudos_qr_codes) q, (select count(*) from public.kudos_awards) a,
                  (select count(*) from public.kudos_challenges) c, (select count(*) from public.kudos_surveys) v`,
        );
      };
      const before = await counts();
      for (const f of FUNCTIONS.filter((x) => x.kind === "admin" || x.kind === "super")) {
        for (const email of [EMAIL[MEMBER]!, EMAIL[GUEST]!]) {
          await actAs(db, email);
          expect(await errorOf(f.call), `${f.sig} as ${email}`).toMatch(ROLE_REFUSAL);
        }
      }
      expect(await counts()).toEqual(before);
    });

    it("an admin (not super) is refused by the super-admin-only ones", async () => {
      for (const f of FUNCTIONS.filter((x) => x.kind === "super")) {
        await actAs(db, EMAIL[HEAD]!);
        expect(await errorOf(f.call), f.sig).toMatch(/Only super admins/);
      }
    });
  });

  describe("the service role", () => {
    it("still runs all 28 (past any role check; the locked one refuses only because it acts for nobody)", async () => {
      for (const f of FUNCTIONS) {
        await asService();
        const error = await errorOf(f.call);
        expect(error ?? "", f.sig).not.toMatch(PERMISSION);
        expect(error ?? "", f.sig).not.toMatch(ROLE_REFUSAL);
        if (f.kind === "locked") expect(error, f.sig).toMatch(/Only the person who asked for it can cancel this request/);
      }
    });

    it("cancels a member's request for them (the web's path now): points back once; someone else's is refused", async () => {
      await asService();
      const { r } = await one<{ r: { redemption: { id: string } } }>("select public.kudos_request_redemption($1, $2, null, null, null, $3, null, null) as r", [MEMBER, PRIZE, "security-pass-key-0002"]);
      expect(await errorOf("select public.kudos_cancel_redemption_for($1, $2)", [r.redemption.id, OTHER])).toMatch(/Only the person who asked/);
      const done = (await one<{ x: { cancelled: boolean; redemption: { status: string; decided_by: string } } }>("select public.kudos_cancel_redemption_for($1, $2) as x", [r.redemption.id, MEMBER])).x;
      expect(done).toMatchObject({ cancelled: true, redemption: { status: "cancelled", decided_by: "requester" } });
      const again = (await one<{ x: { cancelled: boolean } }>("select public.kudos_cancel_redemption_for($1, $2) as x", [r.redemption.id, MEMBER])).x;
      expect(again.cancelled).toBe(false);
      await actAsSuperuser(db);
      expect((await rows<{ kind: string }>("select kind from public.points_ledger where redemption_id = $1 order by created_at, kind", [r.redemption.id])).map((x) => x.kind)).toEqual(["hold", "release"]);
    });
  });

  describe("kept functions still work for the right people", () => {
    it("a member: their person id, the points and surveys settings, the leaderboard, visitor notes", async () => {
      await actAs(db, EMAIL[MEMBER]!);
      expect((await one<{ id: string }>("select public.my_person_id() as id")).id).toBe(MEMBER);
      expect(await rows("select points_enabled from public.points_config()")).toEqual([{ points_enabled: true }]);
      expect(await rows("select surveys_enabled from public.kudos_surveys_config()")).toEqual([{ surveys_enabled: true }]);
      expect(await errorOf("select * from public.points_leaderboard(null, null, 5)")).toBeNull();
      expect(await rows("select * from public.kudos_visitor_recognitions(null, 5)")).toEqual([]);
      // The policies that call the helpers still run for a member.
      for (const table of ["kudos_challenges", "kudos_challenge_groups", "kudos_surveys", "kudos_survey_questions", "kudos_survey_rounds", "points_ledger", "redemptions", "kudos_celebration_prefs"]) {
        expect(await errorOf(`select count(*) from public.${table}`), table).toBeNull();
      }
      expect((await one<{ n: number }>("select count(*)::int as n from public.points_ledger")).n).toBeGreaterThan(0);
      expect(await rows(`select public.kudos_challenge_visible('${NOWHERE}') as v, public.kudos_survey_invited('${NOWHERE}') as i, public.kudos_survey_round_invited('${NOWHERE}') as r`)).toEqual([{ v: false, i: false, r: false }]);
    });

    it("someone signed in who isn't in the directory gets nothing from the reads", async () => {
      await actAs(db, "stranger@example.com");
      expect((await one<{ id: string | null }>("select public.my_person_id() as id")).id).toBeNull();
      expect(await rows("select * from public.points_config()")).toEqual([]);
      expect(await rows("select * from public.kudos_surveys_config()")).toEqual([]);
      expect(await rows("select * from public.kudos_my_celebrations()")).toEqual([]);
    });

    it("a member's own birthday and switches", async () => {
      await actAs(db, EMAIL[MEMBER]!);
      expect((await one<{ r: unknown }>("select public.kudos_set_my_birthday(3, 14) as r")).r).toEqual({ month: 3, day: 14 });
      await one("select public.kudos_set_my_celebration_prefs(false, true)");
      expect(await rows("select * from public.kudos_my_celebrations()")).toEqual([{ birthday_month: 3, birthday_day: 14, has_start_date: false, birthday_post: false, anniversary_post: true }]);
      expect((await one<{ r: boolean }>("select public.kudos_clear_my_birthday() as r")).r).toBe(true);
      // A guest isn't a counted teammate.
      await actAs(db, EMAIL[GUEST]!);
      expect(await errorOf("select public.kudos_set_my_birthday(3, 14)")).toMatch(/Only active teammates/);
    });

    it("an admin's own session: groups and segments save and delete; results pass the role check", async () => {
      await actAs(db, EMAIL[HEAD]!);
      const group = (await one<{ id: string }>("select public.kudos_save_group(null, $1::jsonb) as id", [JSON.stringify({ name: "Security pass group", memberIds: [MEMBER, OTHER] })])).id;
      const segment = (await one<{ id: string }>("select public.kudos_save_segment(null, $1::jsonb) as id", [JSON.stringify({ name: "Security pass segment", groupIds: [group] })])).id;
      expect((await one<{ r: boolean }>("select public.kudos_delete_segment($1) as r", [segment])).r).toBe(true);
      expect((await one<{ r: boolean }>("select public.kudos_delete_group($1) as r", [group])).r).toBe(true);
      expect(await errorOf(`select public.kudos_survey_results('${NOWHERE}')`)).toMatch(/doesn't exist/);
      expect((await one<{ r: boolean }>(`select public.kudos_close_survey_round('${NOWHERE}') as r`)).r).toBe(false);
      // An owner too (the allowlist), and a super admin past the super-only check.
      await actAs(db, OWNER);
      expect(await errorOf(`select public.kudos_survey_results('${NOWHERE}')`)).toMatch(/doesn't exist/);
      await actAs(db, EMAIL[BOSS]!);
      expect(await errorOf(`select public.kudos_set_award_state('${NOWHERE}', 'archive')`)).toMatch(/doesn't exist anymore/);
    });
  });

  describe("foreign key indexes", () => {
    it("the 13 exist, one column each, on the right table", async () => {
      await actAsSuperuser(db);
      for (const [table, column] of FK_INDEXES) {
        const idx = await rows<{ indexdef: string }>("select indexdef from pg_indexes where schemaname = 'public' and indexname = $1", [`${table}_${column}_idx`]);
        expect(idx, `${table}.${column}`).toHaveLength(1);
        expect(idx[0]!.indexdef).toBe(`CREATE INDEX ${table}_${column}_idx ON public.${table} USING btree (${column})`);
      }
    });

    it("every foreign key on a Kudos table now leads some index", async () => {
      await actAsSuperuser(db);
      const bare = await rows<{ fk: string }>(
        `select c.conrelid::regclass::text || '.' || c.conname as fk
         from pg_constraint c join pg_class t on t.oid = c.conrelid
         where c.contype = 'f' and c.connamespace = 'public'::regnamespace
           and (t.relname = 'kudos' or t.relname like 'kudos\\_%' or t.relname = 'points_ledger')
           and not exists (
             select 1 from pg_index i
             where i.indrelid = c.conrelid and (i.indkey::int2[])[0:cardinality(c.conkey) - 1] = c.conkey
           )`,
      );
      expect(bare).toEqual([]);
    });
  });

  describe("running it again", () => {
    it("changes nothing the second time", async () => {
      const before = await snapshot();
      await actAsSuperuser(db);
      await db.exec(MIGRATION.sql);
      expect(await snapshot()).toEqual(before);
    });

    it("re-running the older cancel file grants the member variant again; running this one after it locks it again", async () => {
      await actAsSuperuser(db);
      await db.exec(OLD_CANCEL.sql);
      const authed = async () => {
        await actAsSuperuser(db);
        return (await one<{ x: boolean }>("select has_function_privilege('authenticated', 'public.kudos_cancel_redemption(uuid)', 'execute') as x")).x;
      };
      expect(await authed()).toBe(true);
      await db.exec(MIGRATION.sql);
      expect(await authed()).toBe(false);
      const { fns } = await snapshot();
      expect(fns.find((f) => f.fn.startsWith("kudos_cancel_redemption("))!.cfg).toEqual(["search_path=public, pg_temp"]);
    });
  });
});
