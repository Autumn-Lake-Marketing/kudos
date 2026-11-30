import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, SKIP_MESSAGE, TEST_DATABASE_URL, type TestDatabase } from "./harness";

const P = (n: number) => `85000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const TZ = "Asia/Hebron";

if (!TEST_DATABASE_URL) console.warn(SKIP_MESSAGE);

/**
 * QR recognition on a real Postgres (CI's postgres:16 service), every call on its own connection:
 * admins approving one note at once decide it once (the row is locked; the others get acted =
 * false) and a teammate's note becomes exactly one kudos; the rate limit counts racing requests
 * exactly (advisory locks per bucket): 20 at once against a limit of 5 let 5 through; one form sent
 * many times at once makes one note; submits, decisions and a rotate at once never deadlock.
 */
describe.skipIf(!TEST_DATABASE_URL)("QR recognition (Postgres, many connections)", () => {
  let db: TestDatabase;
  let next = 0;
  let keys = 0;
  let tokens = 0;
  const key = () => `qr-race-key-${(keys += 1).toString().padStart(8, "0")}`;
  const token = () => `${"r".repeat(40)}${(tokens += 1).toString().padStart(3, "0")}`;

  async function person(role: "member" | "admin" = "member"): Promise<string> {
    const id = P((next += 1));
    await db.service("insert into public.people (id, slack_user_id, email, display_name) values ($1, $2, $3, $4)", [id, `UQR${next}`, `qr.person${next}@example.com`, `Person ${next}`]);
    if (role !== "member") await db.service("insert into public.people_giving_settings (person_id, role) values ($1, $2)", [id, role]);
    return id;
  }
  async function code(mode: "external" | "internal" = "external", moderated = true): Promise<string> {
    const p = { label: `Race code ${(next += 1)}`, mode, moderated, scope: "everyone", active: true, token: token() };
    return (await db.service<{ id: string }>("select public.kudos_save_qr_code(null, $1::jsonb) as id", [JSON.stringify(p)])).rows[0]!.id;
  }
  type Submitted = { r: { kind: string; created: boolean; recognition?: { id: string } } };
  function submit(codeId: string, recipient: string, over: Record<string, unknown> = {}) {
    const p = { key: key(), mode: "external", clientHash: "race-client-hash-0001", recipientIds: [recipient], message: "Thanks!", name: "Dana", timezone: TZ, ...over };
    return db.service<Submitted>("select public.kudos_qr_submit($1, $2::jsonb) as r", [codeId, JSON.stringify(p)]).then((res) => res.rows[0]!.r);
  }
  type Moderated = { r: { acted: boolean; recognition: { status: string; moderated_by_person_id: string } } };
  const moderate = (id: string, admin: string, decision = "approve") =>
    db.service<Moderated>("select public.kudos_qr_moderate($1, $2, $3, null, null, $4) as r", [id, admin, decision, TZ]).then((res) => res.rows[0]!.r);
  const count = async (text: string, params: unknown[] = []) => (await db.service<{ n: number }>(text, params)).rows[0]!.n;

  beforeAll(async () => {
    db = await createTestDatabase();
  }, 120_000);
  afterAll(async () => db?.close());

  it("4 admins approving one visitor note at once: one acts, the rest get acted = false", async () => {
    const admins = [await person("admin"), await person("admin"), await person("admin"), await person("admin")];
    const recipient = await person();
    const c = await code();
    const id = (await submit(c, recipient)).recognition!.id;
    const results = await Promise.all(admins.map((a, i) => moderate(id, a, i % 2 === 0 ? "approve" : "spam")));
    expect(results.filter((r) => r.acted)).toHaveLength(1);
    const winner = results.find((r) => r.acted)!.recognition;
    for (const r of results) expect(r.recognition.status).toBe(winner.status);
  });

  it("a teammate's note approved by 4 admins at once becomes exactly one kudos", async () => {
    const admins = [await person("admin"), await person("admin"), await person("admin"), await person("admin")];
    const [giver, recipient] = [await person(), await person()];
    const c = await code("internal", true);
    const id = (await submit(c, recipient, { mode: "internal", giverId: giver })).recognition!.id;
    const results = await Promise.all(admins.map((a) => moderate(id, a)));
    expect(results.filter((r) => r.acted)).toHaveLength(1);
    expect(await count("select count(*)::int as n from public.kudos where source = 'qr' and giver_id = $1", [giver])).toBe(1);
  });

  it("20 lookups at once against a limit of 5: exactly 5 counted, 15 refused", async () => {
    const rules = JSON.stringify([{ bucket: "client:race:h", limit: 5, seconds: 600 }, { bucket: "code:race", limit: 1000, seconds: 86400 }]);
    const results = await Promise.all(Array.from({ length: 20 }, () => db.service<{ r: string | null }>("select public.kudos_qr_take('lookup', $1::jsonb) as r", [rules]).then((res) => res.rows[0]!.r)));
    expect(results.filter((r) => r === null)).toHaveLength(5);
    expect(results.filter((r) => r === "client:race:h")).toHaveLength(15);
    expect(await count("select count(*)::int as n from public.kudos_qr_rate_events where bucket = 'code:race'")).toBe(5);
  });

  it("one form sent 6 times at once makes one note", async () => {
    const recipient = await person();
    const c = await code();
    const k = key();
    const results = await Promise.all(Array.from({ length: 6 }, () => submit(c, recipient, { key: k })));
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.recognition!.id)).size).toBe(1);
    expect(await count("select count(*)::int as n from public.kudos_external_recognitions where request_key = $1", [k])).toBe(1);
  });

  it("submits, decisions and a rotate at once: no deadlock, everything lands", async () => {
    const admin = await person("admin");
    const recipient = await person();
    const c = await code();
    const first = await Promise.all(Array.from({ length: 4 }, () => submit(c, recipient)));
    await Promise.all([
      ...first.map((r, i) => moderate(r.recognition!.id, admin, i % 2 ? "reject" : "approve")),
      ...Array.from({ length: 4 }, () => submit(c, recipient)),
      db.service("select public.kudos_rotate_qr_code($1, $2)", [c, token()]),
      db.service("select public.kudos_set_qr_code_active($1, true)", [c]),
    ]);
    expect(await count("select count(*)::int as n from public.kudos_external_recognitions where qr_code_id = $1", [c])).toBe(8);
    expect(await count("select count(*)::int as n from public.kudos_external_recognitions where qr_code_id = $1 and status <> 'pending'", [c])).toBe(4);
  });
});
