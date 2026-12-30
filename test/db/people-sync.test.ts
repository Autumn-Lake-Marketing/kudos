import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actAs, actAsSuperuser, createDatabase } from "./pglite";

const P = (n: number) => `7b000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;

const profile = (slackId: string, email: string | null, extra: Record<string, unknown> = {}) => ({
  slack_user_id: slackId,
  email,
  display_name: `Name ${slackId}`,
  real_name: null,
  avatar_url: null,
  title: null,
  is_active: true,
  is_bot: false,
  slack_team_id: "T0KUDOS",
  is_guest: false,
  ...extra,
});

describe("people from Slack (PGlite)", () => {
  let db: PGlite;
  async function upsert(p: unknown, create = true) {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
    return (await db.query<{ r: { created: boolean; person: { id: string; email: string | null; is_guest: boolean } | null } }>("select public.upsert_person_from_slack($1::jsonb, $2) as r", [JSON.stringify(p), create])).rows[0]!.r;
  }
  const count = async (sql: string, params: unknown[] = []) => {
    await actAsSuperuser(db);
    return (await db.query<{ n: number }>(sql, params)).rows[0]!.n;
  };

  beforeAll(async () => {
    db = await createDatabase();
  }, 60_000);
  afterAll(async () => db?.close());

  it("F16: saves a profile once; the same Slack id again updates the same row", async () => {
    const first = await upsert(profile("U0SYNC1", "sync.one@example.com"));
    const again = await upsert(profile("U0SYNC1", "sync.one@example.com", { display_name: "Renamed" }));
    expect(first.created).toBe(true);
    expect(again).toMatchObject({ created: false, person: { id: first.person!.id } });
    expect(await count("select count(*)::int as n from public.people where slack_user_id = 'U0SYNC1'")).toBe(1);
  });

  it("F22: links a bare placeholder row with the same email", async () => {
    await actAsSuperuser(db);
    await db.query("insert into public.people (id, email, display_name) values ($1, 'placeholder@example.com', 'Placeholder')", [P(1)]);
    const saved = await upsert(profile("U0PLACE1", "Placeholder@Example.com"));
    expect(saved).toMatchObject({ created: false, person: { id: P(1), email: "placeholder@example.com" } });
  });

  it("F22: never takes over a row with history (points, kudos or redemptions): its own row, without the email", async () => {
    await actAsSuperuser(db);
    await db.query("insert into public.people (id, email, display_name) values ($1, 'history@example.com', 'Has history'), ($2, 'other@example.com', 'Other')", [P(2), P(3)]);
    await db.exec("set role service_role");
    await db.query("select public.adjust_points($1, 500, 'seed credit', 'admin@example.com')", [P(2)]);
    const saved = await upsert(profile("U0HIST1", "history@example.com"));
    expect(saved.created).toBe(true);
    expect(saved.person!.id).not.toBe(P(2));
    expect(saved.person!.email).toBeNull();
    await actAsSuperuser(db);
    expect((await db.query("select slack_user_id, email from public.people where id = $1", [P(2)])).rows[0]).toEqual({ slack_user_id: null, email: "history@example.com" });
    // A row that gave or received kudos counts as history too.
    await db.query("insert into public.people (id, email, display_name) values ($1, 'kudos.history@example.com', 'Kudos history')", [P(4)]);
    await db.exec("set role service_role");
    await db.query("select public.create_kudos($1, $2::uuid[], null, 'thanks', 'modal', null)", [P(3), `{${P(4)}}`]);
    expect((await upsert(profile("U0HIST2", "kudos.history@example.com"))).person!.id).not.toBe(P(4));
  });

  it("F16/F22: a known Slack user whose email changes to someone else's keeps their own (no unique-index failure)", async () => {
    await actAsSuperuser(db);
    await db.query("insert into public.people (id, email, display_name) values ($1, 'taken.email@example.com', 'Taken')", [P(5)]);
    const first = await upsert(profile("U0MOVER", "mover.before@example.com"));
    const moved = await upsert(profile("U0MOVER", "Taken.Email@example.com"));
    expect(moved).toMatchObject({ created: false, person: { id: first.person!.id, email: "mover.before@example.com" } });
    await actAsSuperuser(db);
    expect((await db.query("select email from public.people where id = $1", [P(5)])).rows[0]).toEqual({ email: "taken.email@example.com" });
  });

  it("create = false only updates someone already there", async () => {
    expect(await upsert(profile("U0NOBODY", "nobody@example.com", { is_guest: true, is_active: false }), false)).toEqual({ created: false, person: null });
    expect(await count("select count(*)::int as n from public.people where slack_user_id = 'U0NOBODY'")).toBe(0);
    const updated = await upsert(profile("U0SYNC1", "sync.one@example.com", { is_guest: true, is_active: false }), false);
    expect(updated.person).toMatchObject({ is_guest: true });
  });

  it("F7: a guest is never a member, even with an active row", async () => {
    await actAsSuperuser(db);
    await db.query("insert into public.people (email, display_name, is_active, is_guest) values ('guest.person@example.com', 'Guest', true, true), ('member.person@example.com', 'Member', true, false)");
    await actAs(db, "guest.person@example.com");
    expect((await db.query<{ m: boolean }>("select public.is_member() as m")).rows[0]!.m).toBe(false);
    expect((await db.query("select id from public.people")).rows).toHaveLength(0);
    await actAs(db, "member.person@example.com");
    expect((await db.query<{ m: boolean }>("select public.is_member() as m")).rows[0]!.m).toBe(true);
  });

  it("is for the service role only", async () => {
    await actAs(db, "member.person@example.com");
    await expect(db.query("select public.upsert_person_from_slack('{}'::jsonb, true)")).rejects.toThrow(/permission denied/);
  });
});
