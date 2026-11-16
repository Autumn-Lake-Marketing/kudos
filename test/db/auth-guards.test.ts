import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";

describe("auth guards in Postgres (PGlite)", () => {
  let db: PGlite;
  const admin = ADMIN_EMAILS[0]!;
  const member = "maya.cohen@example.com";
  const one = async <T>(sql: string) => (await db.query<T>(sql)).rows[0] as T;

  beforeAll(async () => {
    db = await createDatabase({ seed: true });
  }, 60_000);
  afterAll(async () => db?.close());

  describe("F21: only a Google sign-in counts", () => {
    it("an allowlisted email signed up another way is neither admin nor member", async () => {
      await actAs(db, admin, { provider: "email" });
      expect(await one("select public.auth_email() as e, public.is_admin() as a, public.is_member() as m")).toEqual({ e: null, a: false, m: false });
      expect((await db.query("select id from public.people limit 1")).rows).toHaveLength(0);
    });

    it("the same email signed in with Google is", async () => {
      await actAs(db, admin);
      expect(await one("select public.auth_email() as e, public.is_admin() as a")).toEqual({ e: admin, a: true });
    });

    it("a Google identity linked to an email account counts", async () => {
      await actAsSuperuser(db);
      await db.query(
        "insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values ('99999999-0000-4000-8000-00000000aaaa', $1, now(), '{\"provider\":\"email\",\"providers\":[\"email\",\"google\"]}')",
        [member],
      );
      await db.query("select set_config('request.jwt.claim.sub', '99999999-0000-4000-8000-00000000aaaa', false)");
      await db.exec("set role authenticated");
      expect(await one("select public.is_member() as m")).toEqual({ m: true });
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
