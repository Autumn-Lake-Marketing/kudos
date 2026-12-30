/**
 * The V1 launch hardening migration (20261221000100_kudos_v1_launch_hardening.sql):
 *
 * - every SELECT policy says exactly what it said before, with its role checks run once per
 *   statement, on a catalogue the size of staging's (the shop crashed on "canceling statement due to
 *   statement timeout": 7.8 s for a regular teammate, because they ran once per row);
 * - food and drink gift cards leave the shop and nothing else does; the block switch;
 * - the digest's switch and week marker;
 * - the daily price bot: reviews only, never points or the regular cost; shipping; manual checks.
 */
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";
import { readMigrations, stripComments } from "./migrations";

const FILE = "20261221000100_kudos_v1_launch_hardening.sql";
const SQL = readMigrations().find((m) => m.file === FILE)?.sql ?? "";
/** The policies' part of the file (section 1), on its own. */
const POLICIES_SQL = SQL.slice(0, SQL.indexOf("-- 2. Blocked gift card groups\n-- ---"));

const MEMBER = "maya.cohen@example.com";
const HELPERS = "is_admin|is_member|can_fulfil_rewards|my_person_id|is_super_admin_user|is_rewards_manager|auth_email";

const prizeId = (n: number) => `5ca1e000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** A catalogue the size of staging's: 200 rewards (some draft, archived or stock-hidden), 300 photos, 80 amounts, 400 more teammates. */
const STAGING_SIZE = `
insert into public.people (slack_user_id, display_name, email, is_active)
  select 'ULOAD' || g, 'Load ' || g, 'load' || g || '@example.com', true from generate_series(1, 400) g;
insert into public.prizes (id, type, category, name, description, brand, point_cost, is_published, is_archived, stock_hidden, sort_order, gift_card_group)
  select ('5ca1e000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid,
    case when g <= 170 then 'gift_card' else 'premium_gift' end, case when g <= 170 then 'gift_cards' else 'premium_gifts' end,
    'Load reward ' || g, repeat('x', 200), 'Brand ' || g, case when g <= 170 then null else 100 end,
    g % 20 <> 0, g % 30 = 0, g % 25 = 0, 1000 + g, case when g <= 170 then 'general_retail' end
  from generate_series(1, 200) g;
insert into public.prize_images (prize_id, url, alt, sort_order)
  select ('5ca1e000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'https://img.example.com/' || g || '/' || k, '', k
  from generate_series(1, 200) g, generate_series(1, case when g > 150 then 3 else 1 end) k;
insert into public.prize_denominations (prize_id, value_cents, point_cost)
  select ('5ca1e000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 1000 * k, 100 * k from generate_series(1, 20) g, generate_series(1, 4) k;
insert into storage.buckets (id, name) values ('another-app', 'another-app');
insert into storage.objects (bucket_id, name) values
  ('kudos-prize-images', 'shown.png'), ('kudos-prize-images', 'archived.png'), ('kudos-branding', 'logo.png'), ('another-app', 'theirs.png');
insert into public.prize_images (prize_id, storage_path, alt, sort_order) values ('${prizeId(1)}', 'shown.png', '', 9), ('${prizeId(30)}', 'archived.png', '', 9);
analyze;
`;

/** The shop's list as PostgREST runs it: the rewards with their amounts, sizes and photos. */
const SHOP_LIST = `
select p.*, d.rows as prize_denominations, v.rows as prize_variants, i.rows as prize_images
from public.prizes p
left join lateral (select coalesce(json_agg(c), '[]') as rows from (select * from public.prize_denominations x where x.prize_id = p.id) c) d on true
left join lateral (select coalesce(json_agg(c), '[]') as rows from (select * from public.prize_variants x where x.prize_id = p.id) c) v on true
left join lateral (select coalesce(json_agg(c), '[]') as rows from (select * from public.prize_images x where x.prize_id = p.id) c) i on true
where p.is_published and not p.is_archived
order by p.sort_order, p.name, p.id limit 1000`;

interface Policy {
  schemaname: string;
  tablename: string;
  policyname: string;
  cmd: string;
  roles: string;
  permissive: string;
  qual: string | null;
  with_check: string | null;
}
const policies = async (db: PGlite) => {
  await actAsSuperuser(db);
  return (await db.query<Policy>("select schemaname, tablename, policyname, cmd, roles::text, permissive, qual, with_check from pg_policies order by 1, 2, 3")).rows;
};
const key = (p: Policy) => `${p.schemaname}.${p.tablename}.${p.policyname}`;
/** "( SELECT is_admin() AS is_admin)" → "is_admin()": the condition with the wrapping taken off again. */
const unwrap = (qual: string | null) => qual?.replace(new RegExp(`\\( SELECT (${HELPERS})\\(\\) AS \\1\\)`, "g"), "$1()") ?? null;
const bare = (qual: string | null) => new RegExp(`\\b(${HELPERS})\\(\\)`).test((qual ?? "").replace(new RegExp(`\\( SELECT (${HELPERS})\\(\\) AS \\1\\)`, "g"), ""));

async function explain(db: PGlite): Promise<{ plan: string; ms: number; buffers: number }> {
  const plan = (await db.query<Record<string, string>>(`explain (analyze, buffers) ${SHOP_LIST}`)).rows.map((r) => r["QUERY PLAN"]!).join("\n");
  return { plan, ms: Number(/Execution Time: ([\d.]+) ms/.exec(plan)![1]), buffers: Number(/Buffers: shared hit=(\d+)/.exec(plan)![1]) };
}

describe("V1 launch hardening migration (static)", () => {
  const sql = stripComments(SQL);

  it("can run twice and touches only Kudos objects; nothing is deleted or opened up", () => {
    expect(SQL).not.toBe("");
    expect(sql).not.toMatch(/\bdelete\s+from\b|\btruncate\b|\bdrop\s+(table|column|function)\b/i);
    for (const m of sql.matchAll(/add\s+column\s+(?!if\s+not\s+exists)/gi)) throw new Error(m[0]);
    for (const m of sql.matchAll(/create\s+policy\s+(\w+)\s+on\s+(\S+)/gi)) {
      expect(sql).toContain(`drop policy if exists ${m[1]} on ${m[2]};`);
      if (m[2]!.startsWith("storage.")) expect(m[1]).toMatch(/^kudos_/);
    }
    for (const m of sql.matchAll(/add\s+constraint\s+(\w+)/gi)) expect(sql).toMatch(new RegExp(`drop constraint if exists ${m[1]};`));
    // No new access for anyone but the server.
    expect([...sql.matchAll(/\bgrant\b[^;]*;/gi)].map((m) => m[0].replace(/\s+/g, " ")).filter((g) => !/to service_role;$/.test(g))).toEqual([]);
    expect(sql).not.toMatch(/\bto\s+(anon|public)\b/i);
  });

  it("every function is SECURITY DEFINER with an empty search path, and only the service role may run it", () => {
    const names = [...sql.matchAll(/create\s+or\s+replace\s+function\s+public\.(\w+)\(/gi)].map((m) => m[1]);
    expect(names).toEqual(["kudos_set_gift_card_group_block", "kudos_add_catalog_gift_card", "kudos_record_price_check", "kudos_record_bot_check", "kudos_ack_shipping_change"]);
    expect([...sql.matchAll(/security definer\s+set search_path = ''/gi)]).toHaveLength(5);
    for (const n of names) expect(sql, n).toMatch(new RegExp(`revoke execute on function public\\.${n}\\([^)]*\\) from public, anon, authenticated;\\s*grant execute on function public\\.${n}\\([^)]*\\) to service_role;`));
  });
});

describe("row level security: the same rules, once per statement (staging-size catalogue)", () => {
  let db: PGlite;
  let before: Policy[];
  let after: Policy[];
  let slow: Awaited<ReturnType<typeof explain>>;
  let seenBefore: Record<string, Record<string, string>>;
  let owner: string;

  /** What each kind of person can read: every table's visible rows, as one hash each. */
  async function visible(): Promise<Record<string, Record<string, string>>> {
    await actAsSuperuser(db);
    const tables = (await db.query<{ t: string }>("select format('%I.%I', schemaname, tablename) as t from pg_tables where schemaname = 'public' or (schemaname = 'storage' and tablename = 'objects') order by 1")).rows.map((r) => r.t);
    const out: Record<string, Record<string, string>> = {};
    const people: Record<string, () => Promise<unknown>> = {
      member: () => actAs(db, MEMBER),
      rewards_manager: () => actAs(db, "load1@example.com"),
      admin: () => actAs(db, "load2@example.com"),
      super_admin: () => actAs(db, "load3@example.com"),
      owner: () => actAs(db, owner),
      // Signed in, but not on the team: nothing.
      stranger: () => actAs(db, "stranger@example.com"),
      left: () => actAs(db, "load4@example.com"),
      anon: () => actAsAnon(db),
    };
    for (const [who, signIn] of Object.entries(people)) {
      await signIn();
      out[who] = {};
      for (const t of tables) {
        try {
          const { rows } = await db.query<{ n: number; h: string | null }>(`select count(*)::int as n, md5(string_agg(x::text, '|' order by x::text)) as h from ${t} x`);
          out[who]![t] = `${rows[0]!.n}:${rows[0]!.h}`;
        } catch (error) {
          out[who]![t] = (error as Error).message;
        }
      }
    }
    await actAsSuperuser(db);
    return out;
  }

  beforeAll(async () => {
    db = await createDatabase({ seed: true, before: FILE });
    await db.exec(STAGING_SIZE);
    owner = (await db.query<{ email: string }>("select email from public.admin_allowlist order by email limit 1")).rows[0]!.email;
    await db.exec(`
      insert into public.people_giving_settings (person_id, role)
        select id, case email when 'load1@example.com' then 'rewards_manager' when 'load2@example.com' then 'admin' else 'super_admin' end
        from public.people where email in ('load1@example.com', 'load2@example.com', 'load3@example.com');
      update public.people set is_active = false where email = 'load4@example.com';
      insert into public.kudos_notification_prefs (person_id) select id from public.people where email in ('load1@example.com', '${MEMBER}');`);
    // Two sign-ins per person below: the first of each makes the rows a sign-in needs, so both reads see the same data.
    await visible();
    seenBefore = await visible();
    before = await policies(db);
    await actAs(db, MEMBER);
    slow = await explain(db);
    await actAsSuperuser(db);
    await db.exec(POLICIES_SQL);
    after = await policies(db);
  }, 180_000);
  afterAll(async () => db?.close());

  it("each policy's condition is the one it replaces; insert, update and delete policies aren't touched", () => {
    expect(after.map(key)).toEqual(before.map(key));
    const changed: string[] = [];
    for (const [i, p] of after.entries()) {
      const old = before[i]!;
      expect({ ...p, qual: unwrap(p.qual) }, key(p)).toEqual(old);
      if (p.qual !== old.qual) {
        changed.push(key(p));
        expect(p.cmd, key(p)).toBe("SELECT");
      }
    }
    expect(changed).toHaveLength(70);
  });

  it("no SELECT policy runs a role check per row (a new one has to be written as (select …) too)", () => {
    const left = after.filter((p) => p.cmd === "SELECT" && (p.schemaname === "public" || p.policyname.startsWith("kudos_")) && bare(p.qual)).map(key);
    expect(left).toEqual([]);
    expect(before.filter((p) => p.cmd === "SELECT" && bare(p.qual)).length).toBe(70);
  });

  it("members, rewards managers, admins, super admins, owners and everyone else read exactly the rows they read before", async () => {
    // The signed-in rows themselves change (a new account per sign-in), so only what they read is compared.
    expect(await visible()).toEqual(seenBefore);
    const rows = (who: string, t: string) => Number(seenBefore[who]![t]!.split(":")[0]);
    // The comparison isn't empty: a member sees the shop and the team, not the drafts or the buying details.
    expect(rows("member", "public.prizes")).toBeGreaterThan(150);
    expect(rows("member", "public.prizes")).toBeLessThan(rows("admin", "public.prizes"));
    expect(rows("rewards_manager", "public.prizes")).toBe(rows("admin", "public.prizes"));
    expect(rows("member", "public.people")).toBeGreaterThan(400);
    expect(rows("member", "public.settings")).toBe(0);
    expect(rows("admin", "public.settings")).toBe(1);
    expect(rows("member", "storage.objects")).toBe(1);
    expect(rows("admin", "storage.objects")).toBe(3);
    for (const who of ["stranger", "left"]) expect(rows(who, "public.prizes"), who).toBe(0);
  }, 60_000);

  it("the shop's list runs its role checks as InitPlans and reads a small part of what it did; well under a second", async () => {
    await actAs(db, MEMBER);
    const fast = await explain(db);
    console.info(`shop list as a member, 200+ rewards: before ${Math.round(slow.ms)} ms / ${slow.buffers} buffers, after ${Math.round(fast.ms)} ms / ${fast.buffers} buffers`);
    // Before: the checks sat in the filters, run for every row.
    expect(slow.plan).toMatch(/Filter: .*is_admin\(\)/);
    expect(slow.plan).not.toContain("InitPlan");
    expect(fast.plan).toContain("InitPlan");
    expect(fast.plan).not.toMatch(new RegExp(`(Filter|Cond): .*\\b(${HELPERS})\\(\\)`));
    expect(fast.buffers * 10).toBeLessThan(slow.buffers);
    expect(fast.ms).toBeLessThan(1_000);
  }, 60_000);

  it("running the policies again changes nothing", async () => {
    await actAsSuperuser(db);
    await db.exec(POLICIES_SQL);
    expect(await policies(db)).toEqual(after);
  });
});

describe("who sees a reward (published, draft, archived, hidden for stock)", () => {
  let db: PGlite;
  const IDS = { shown: prizeId(901), draft: prizeId(902), archived: prizeId(903), hidden: prizeId(904) };

  beforeAll(async () => {
    db = await createDatabase({ seed: true });
    await db.exec(`
      insert into public.prizes (id, type, category, name, brand, is_published, is_archived, stock_hidden) values
        ('${IDS.shown}', 'gift_card', 'gift_cards', 'Shown', 'B', true, false, false), ('${IDS.draft}', 'gift_card', 'gift_cards', 'Draft', 'B', false, false, false),
        ('${IDS.archived}', 'gift_card', 'gift_cards', 'Archived', 'B', true, true, false), ('${IDS.hidden}', 'gift_card', 'gift_cards', 'Hidden', 'B', true, false, true);
      insert into public.prize_images (prize_id, url) select id, 'https://img.example.com/x' from public.prizes where id in ('${Object.values(IDS).join("','")}');
      insert into public.prize_denominations (prize_id, value_cents, point_cost) select id, 1000, 100 from public.prizes where id in ('${Object.values(IDS).join("','")}');
      insert into public.people_giving_settings (person_id, role) select id, 'admin' from public.people where email = 'omar.haddad@example.com';`);
  }, 60_000);
  afterAll(async () => db?.close());

  const names = async (sql: string) => (await db.query<{ name: string }>(sql)).rows.map((r) => r.name).sort();
  const ids = `('${Object.values(IDS).join("','")}')`;
  const read = async () => ({
    prizes: await names(`select name from public.prizes where id in ${ids}`),
    photos: (await db.query<{ n: number }>(`select count(*)::int as n from public.prize_images where prize_id in ${ids}`)).rows[0]!.n,
    amounts: (await db.query<{ n: number }>(`select count(*)::int as n from public.prize_denominations where prize_id in ${ids}`)).rows[0]!.n,
  });

  it("a member: only what's in the shop, with its photos and amounts", async () => {
    await actAs(db, MEMBER);
    expect(await read()).toEqual({ prizes: ["Shown"], photos: 1, amounts: 1 });
  });
  it("an admin: all of them", async () => {
    await actAs(db, "omar.haddad@example.com");
    expect(await read()).toEqual({ prizes: ["Archived", "Draft", "Hidden", "Shown"], photos: 4, amounts: 4 });
  });
  it("anonymous: nothing", async () => {
    await actAsAnon(db);
    for (const t of ["prizes", "prize_images", "prize_denominations"]) {
      const n = await db.query<{ n: number }>(`select count(*)::int as n from public.${t}`).then((r) => r.rows[0]!.n, () => 0);
      expect(n, t).toBe(0);
    }
    await actAsSuperuser(db);
  });
});

/** Runs a call as the server's service role. */
async function svc<T>(db: PGlite, sql: string, args: unknown[] = []): Promise<T> {
  await db.exec("reset role; set role service_role");
  try {
    return (await db.query<{ r: T }>(sql, args)).rows[0]!.r;
  } finally {
    await db.exec("reset role");
  }
}

describe("blocked gift card groups", () => {
  let db: PGlite;
  const card = (n: number, name: string, group: string | null, extra: { type?: string; hidden?: boolean; archived?: boolean; published?: boolean } = {}) =>
    `('${prizeId(n)}', '${extra.type ?? "gift_card"}', '${extra.type === "custom" ? "experiences" : "gift_cards"}', '${name}', 'B', ${extra.type === "custom" ? 10 : "null"}, ${extra.published ?? true}, ${extra.archived ?? false}, ${extra.hidden ?? false}, ${group ? `'${group}'` : "null"})`;

  beforeAll(async () => {
    db = await createDatabase({ seed: true, before: FILE });
    await db.exec(`insert into public.prizes (id, type, category, name, brand, point_cost, is_published, is_archived, stock_hidden, gift_card_group) values
      ${[
        card(1, "Panera Bread", "food_and_drink"),
        card(2, "Uber Eats", "food_and_drink"),
        card(3, "Qdoba", "food_and_drink", { hidden: true }),
        card(4, "Unpublished Diner", "food_and_drink", { published: false }),
        card(5, "Kroger", "grocery_and_supermarkets"),
        card(6, "Virtual Visa", "visa_card"),
        card(7, "Target", "general_retail"),
        card(8, "No group yet", null),
        card(9, "Team lunch", null, { type: "custom" }),
      ].join(",\n")};`);
    const person = (await db.query<{ id: string }>("select id from public.people where email = $1", [MEMBER])).rows[0]!.id;
    await db.query("insert into public.prize_denominations (id, prize_id, value_cents, point_cost) values ('5ca1e0de-0000-4000-8000-000000000001', $1, 1000, 100)", [prizeId(1)]);
    await db.query("insert into public.redemptions (person_id, prize_id, denomination_id, prize_name, option_label, points) values ($1, $2, '5ca1e0de-0000-4000-8000-000000000001', 'Panera Bread', '$10', 100)", [person, prizeId(1)]);
    await db.exec(SQL);
  }, 60_000);
  afterAll(async () => db?.close());

  const archived = async () => (await db.query<{ name: string }>(`select name from public.prizes where id::text like '5ca1e000%' and is_archived order by name`)).rows.map((r) => r.name);

  it("archives every food and drink card (hidden and draft ones too) and leaves grocery, retail, Visa and the rest", async () => {
    expect(await archived()).toEqual(["Panera Bread", "Qdoba", "Uber Eats", "Unpublished Diner"]);
    // Only archived: nothing else about a card changed, and no row went.
    const row = (await db.query<{ is_published: boolean; stock_hidden: boolean }>("select is_published, stock_hidden from public.prizes where id = $1", [prizeId(3)])).rows[0]!;
    expect(row).toEqual({ is_published: true, stock_hidden: true });
    expect((await db.query<{ g: string[] }>("select blocked_gift_card_groups as g from public.settings where id")).rows[0]!.g).toEqual(["food_and_drink"]);
  });

  it("past requests keep their card, and a member no longer sees it", async () => {
    expect((await db.query<{ name: string }>("select p.name from public.redemptions r join public.prizes p on p.id = r.prize_id where r.prize_id = $1", [prizeId(1)])).rows).toEqual([{ name: "Panera Bread" }]);
    await actAs(db, MEMBER);
    const seen = (await db.query<{ name: string }>("select name from public.prizes where id::text like '5ca1e000%' order by name")).rows.map((r) => r.name);
    await actAsSuperuser(db);
    expect(seen).toEqual(["Kroger", "No group yet", "Target", "Team lunch", "Virtual Visa"]);
  });

  it("unblocking restores nothing by itself and running the file again then archives nothing; blocking archives in the same step", async () => {
    const block = (group: string, on: boolean) => svc<{ changed: boolean; archived: number }>(db, "select public.kudos_set_gift_card_group_block($1, $2) as r", [group, on]);
    expect(await block("food_and_drink", false)).toEqual({ changed: true, archived: 0 });
    expect(await archived()).toHaveLength(4);
    await db.query("update public.prizes set is_archived = false where id = $1", [prizeId(1)]);
    await db.exec(SQL);
    expect(await archived()).toEqual(["Qdoba", "Uber Eats", "Unpublished Diner"]);
    expect(await block("food_and_drink", true)).toEqual({ changed: true, archived: 1 });
    expect(await block("food_and_drink", true)).toEqual({ changed: false, archived: 0 });
    expect(await archived()).toHaveLength(4);
  });

  it("the sync's new card is saved with its group, or not at all when the group is blocked now", async () => {
    const plan = (name: string) => JSON.stringify({ prize: { type: "gift_card", category: "gift_cards", name, brand: name, is_published: true, amount_mode: "any", amount_min_cents: 500, amount_max_cents: 5000, tremendous_product_id: "NEWCARD0001" }, images: [{ url: "https://img.example.com/n.png", alt: "" }] });
    const add = (n: number, name: string, group: string) => svc<boolean>(db, "select public.kudos_add_catalog_gift_card($1, $2::jsonb, $3) as r", [prizeId(n), plan(name), group]);
    const row = async (n: number) => (await db.query("select name, gift_card_group, is_published, is_archived from public.prizes where id = $1", [prizeId(n)])).rows;
    expect(await add(50, "New diner", "food_and_drink")).toBe(false);
    expect(await row(50)).toEqual([]);
    expect(await add(51, "New store", "general_retail")).toBe(true);
    expect(await row(51)).toEqual([{ name: "New store", gift_card_group: "general_retail", is_published: true, is_archived: false }]);
    expect((await db.query("select url from public.prize_images where prize_id = $1", [prizeId(51)])).rows).toHaveLength(1);
    await expect(svc(db, "select public.kudos_add_catalog_gift_card($1, $2::jsonb, 'home') as r", [prizeId(52), JSON.stringify({ prize: { type: "custom", category: "experiences", name: "No", point_cost: 5 } })])).rejects.toThrow(/gift card and its group/);
    await actAs(db, MEMBER);
    await expect(db.query("select public.kudos_add_catalog_gift_card($1, $2::jsonb, 'home')", [prizeId(53), plan("Mine")])).rejects.toThrow(/permission denied/);
    await actAsSuperuser(db);
    await db.query("delete from public.prizes where id = $1", [prizeId(51)]);
  });

  it("refuses a bad group, and anyone but the server", async () => {
    await expect(svc(db, "select public.kudos_set_gift_card_group_block('Food & drink', true) as r")).rejects.toThrow(/Pick a gift card group/);
    await actAs(db, (await db.query<{ email: string }>("select email from public.admin_allowlist limit 1")).rows[0]!.email);
    await expect(db.query("select public.kudos_set_gift_card_group_block('visa_card', true)")).rejects.toThrow(/permission denied/);
    await actAsSuperuser(db);
    await expect(db.query("update public.settings set blocked_gift_card_groups = '{Bad Group}' where id")).rejects.toThrow(/blocked_gift_card_groups_check/);
  });
});

describe("the digest's switch", () => {
  it("on by default, saved by the server; a teammate reads their own row only and can't write it past the server", async () => {
    const db = await createDatabase({ seed: true });
    const id = async (email: string) => (await db.query<{ id: string }>("select id from public.people where email = $1", [email])).rows[0]!.id;
    const [mine, theirs] = [await id(MEMBER), await id("omar.haddad@example.com")];
    await db.query("insert into public.kudos_notification_prefs (person_id) values ($1), ($2)", [mine, theirs]);
    await actAs(db, MEMBER);
    expect((await db.query<{ person_id: string; request_digest: boolean }>("select person_id, request_digest from public.kudos_notification_prefs")).rows).toEqual([{ person_id: mine, request_digest: true }]);
    await expect(db.query("update public.kudos_notification_prefs set request_digest = false")).rejects.toThrow(/permission denied/);
    await db.exec("reset role; set role service_role");
    await db.query("update public.kudos_notification_prefs set request_digest = false where person_id = $1", [mine]);
    await actAsSuperuser(db);
    const rows = (await db.query<{ person_id: string; request_digest: boolean }>("select person_id, request_digest from public.kudos_notification_prefs")).rows;
    expect(Object.fromEntries(rows.map((r) => [r.person_id, r.request_digest]))).toEqual({ [mine]: false, [theirs]: true });
    await db.close();
  }, 60_000);
});

describe("the daily price and shipping check", () => {
  let db: PGlite;
  const GIFT = prizeId(500);
  type Done = { review: { id: string; new_cost_cents: number; new_points: number } | null; hidden: boolean; shipping_changed: boolean };
  const bot = (o: { result?: string; seen?: number | null; regular?: number | null; stock?: string; sale?: boolean; ship?: number | null; note?: string } = {}) =>
    svc<Done>(db, "select public.kudos_record_bot_check($1, $2, $3, $4, $5, $6, $7, 'https://shop.example.com/gift', $8) as r", [
      GIFT,
      o.result ?? "ok",
      o.seen === undefined ? 4200 : o.seen,
      o.regular ?? null,
      o.stock ?? "in_stock",
      o.sale ?? false,
      o.ship ?? null,
      o.note ?? null,
    ]);
  const gift = async () =>
    (
      await db.query<Record<string, unknown>>(
        `select p.point_cost, p.stock_hidden, s.regular_cost_cents, s.current_cost_cents, s.stock_status, s.on_sale, s.price_source, s.last_checked_at is null as never_read,
          s.bot_checked_at is not null as bot_checked, s.bot_result, s.bot_note, s.shipping_cents, s.shipping_was_cents
         from public.prizes p join public.prize_sourcing s on s.prize_id = p.id where p.id = $1`,
        [GIFT],
      )
    ).rows[0]!;
  const waiting = async () => (await db.query<{ id: string }>("select id from public.prize_price_reviews where prize_id = $1 and status = 'pending'", [GIFT])).rows;
  const checks = async () => (await db.query<{ n: number }>("select count(*)::int as n from public.prize_price_checks where prize_id = $1 and checked_by = 'bot'", [GIFT])).rows[0]!.n;

  beforeAll(async () => {
    db = await createDatabase({ seed: true });
  }, 60_000);
  afterAll(async () => db?.close());
  // $42.00 × 1.07 at 10 points = $1 → 450 points.
  beforeEach(async () => {
    await actAsSuperuser(db);
    await db.exec("begin");
    await db.exec(`
      insert into public.prizes (id, type, category, name, point_cost, is_published) values ('${GIFT}', 'premium_gift', 'premium_gifts', 'Bot gift', 450, true);
      insert into public.prize_sourcing (prize_id, buy_url, regular_cost_cents, current_cost_cents, stock_status) values ('${GIFT}', 'https://shop.example.com/gift', 4200, 4200, 'in_stock');`);
    return async () => {
      await db.exec("rollback");
      await db.exec("reset role");
    };
  });

  it("the same price: a history row by the bot, nothing to review, nothing changed", async () => {
    expect(await bot()).toMatchObject({ review: null, hidden: false, shipping_changed: false });
    expect(await gift()).toMatchObject({ point_cost: 450, regular_cost_cents: 4200, bot_checked: true, bot_result: "ok", stock_status: "in_stock" });
    expect(await checks()).toBe(1);
  });

  it("a price that moves the points waits for an admin: points and the regular cost stay; the same price the next day keeps that review", async () => {
    const first = await bot({ seen: 5000 });
    expect(first.review).toMatchObject({ new_cost_cents: 5000, new_points: 535 });
    expect(await gift()).toMatchObject({ point_cost: 450, regular_cost_cents: 4200, current_cost_cents: 5000 });
    expect((await bot({ seen: 5000 })).review).toBeNull();
    expect(await waiting()).toEqual([{ id: first.review!.id }]);
    // Another price replaces it.
    const next = await bot({ seen: 5500 });
    expect(await waiting()).toEqual([{ id: next.review!.id }]);
  });

  it("a dismissed price doesn't come back the next day; a different one does; an accepted one changes the points once", async () => {
    const { review } = await bot({ seen: 5000 });
    await svc(db, "select public.kudos_decide_price_review($1, false, 'boss@example.com') as r", [review!.id]);
    expect((await bot({ seen: 5000 })).review).toBeNull();
    expect(await waiting()).toEqual([]);
    const next = await bot({ seen: 5200 });
    expect(next.review).not.toBeNull();
    await svc(db, "select public.kudos_decide_price_review($1, true, 'boss@example.com') as r", [next.review!.id]);
    expect(await gift()).toMatchObject({ point_cost: 560, regular_cost_cents: 5200 });
    expect((await bot({ seen: 5200 })).review).toBeNull();
  });

  it("a small move is history only: the regular cost stays, so small moves add up to a review", async () => {
    expect((await bot({ seen: 4201 })).review).toBeNull();
    expect(await gift()).toMatchObject({ regular_cost_cents: 4200, current_cost_cents: 4201 });
    expect((await bot({ seen: 4300 })).review).toMatchObject({ new_points: 465 });
  });

  it("a sale with its list price isn't a price change; one without says nothing about the regular price", async () => {
    expect((await bot({ seen: 3000, regular: 4200, sale: true })).review).toBeNull();
    expect((await bot({ seen: 3000, sale: true })).review).toBeNull();
    expect(await gift()).toMatchObject({ point_cost: 450, regular_cost_cents: 4200, current_cost_cents: 3000, on_sale: true });
  });

  it("sold out hides it, in stock shows it again; a page that doesn't say leaves the stock alone", async () => {
    expect((await bot({ seen: null, stock: "out_of_stock" })).hidden).toBe(true);
    await bot({ stock: "unknown" });
    expect(await gift()).toMatchObject({ stock_hidden: true, stock_status: "out_of_stock", bot_result: "ok" });
    expect((await bot()).hidden).toBe(false);
  });

  it("a gift an admin marked discontinued stays hidden and discontinued through sold out, in stock and back (review r1)", async () => {
    await svc(db, "select public.kudos_record_price_check($1, null, null, 'discontinued', false, null, 'admin', 'boss@example.com', null) as r", [GIFT]);
    for (const stock of ["out_of_stock", "in_stock", "unknown", "in_stock"]) {
      expect((await bot({ stock })).hidden, stock).toBe(true);
      expect(await gift(), stock).toMatchObject({ stock_status: "discontinued", stock_hidden: true, bot_result: "ok" });
    }
    // An admin's own check brings it back.
    await svc(db, "select public.kudos_record_price_check($1, 4200, null, 'in_stock', false, null, 'admin', 'boss@example.com', null) as r", [GIFT]);
    expect(await gift()).toMatchObject({ stock_status: "in_stock", stock_hidden: false });
  });

  it("a page it can't read: recorded with the reason, marked for an admin, and what was known stays", async () => {
    await bot({ ship: 599 });
    const known = await gift();
    expect(await bot({ result: "manual", seen: 9999, stock: "out_of_stock", ship: 0, note: "The store blocked the check (HTTP 403)." })).toMatchObject({ review: null, hidden: false });
    expect(await gift()).toEqual({ ...known, bot_result: "manual", bot_note: "The store blocked the check (HTTP 403)." });
    const last = (await db.query<Record<string, unknown>>("select observed_cents, stock_status, checked_by, actor, note from public.prize_price_checks where prize_id = $1 and note is not null", [GIFT])).rows;
    expect(last).toEqual([{ observed_cents: null, stock_status: "unknown", checked_by: "bot", actor: "price-check", note: "The store blocked the check (HTTP 403)." }]);
    // Read again later: the mark goes.
    await bot();
    expect(await gift()).toMatchObject({ bot_result: "ok", bot_note: null });
  });

  it("shipping: the first seen is kept; free ↔ paid or past the threshold is flagged until an admin clears it", async () => {
    expect((await bot({ ship: 0 })).shipping_changed).toBe(false);
    expect(await gift()).toMatchObject({ shipping_cents: 0, shipping_was_cents: null });
    expect((await bot({ ship: 599 })).shipping_changed).toBe(true);
    // No shipping on the page the next day: nothing invented, the flag stays.
    expect((await bot({ ship: null })).shipping_changed).toBe(false);
    expect(await gift()).toMatchObject({ shipping_cents: 599, shipping_was_cents: 0 });
    const ack = (seen: number) => svc<boolean>(db, "select public.kudos_ack_shipping_change($1, $2, 'boss@example.com') as r", [GIFT, seen]);
    expect(await ack(499)).toBe(false);
    expect(await ack(599)).toBe(true);
    expect(await ack(599)).toBe(false);
    // Within 10% of $5.99: left out, so small moves are compared with $5.99 and add up.
    expect((await bot({ ship: 640 })).shipping_changed).toBe(false);
    expect(await gift()).toMatchObject({ shipping_cents: 599, shipping_was_cents: null });
    expect((await bot({ ship: 700 })).shipping_changed).toBe(true);
    // Back to what it was before anyone looked: nothing to look at.
    expect((await bot({ ship: 599 })).shipping_changed).toBe(false);
    expect(await gift()).toMatchObject({ shipping_cents: 599, shipping_was_cents: null, point_cost: 450 });
  });

  it("only the server can record or clear one; members never see any of it", async () => {
    await actAs(db, MEMBER);
    await db.exec("savepoint s");
    await expect(db.query("select public.kudos_record_bot_check($1, 'ok', 1, null, 'in_stock', false, null, null, null)", [GIFT])).rejects.toThrow(/permission denied/);
    await db.exec("rollback to savepoint s");
    await expect(db.query("select public.kudos_ack_shipping_change($1, 0, 'x')", [GIFT])).rejects.toThrow(/permission denied/);
    await db.exec("rollback to savepoint s");
    expect((await db.query("select * from public.prize_sourcing")).rows).toEqual([]);
  });
});
