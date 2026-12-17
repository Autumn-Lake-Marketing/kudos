/**
 * Step 7: the Admin > Analytics report (/admin/export/report). Admins only (403 for members and
 * anon), no-store, the file name; CSV (one file streamed, or a zip), Excel (parsed back: a sheet
 * per dataset, frozen header, real dates); every text cell formula-neutralized; nothing private in
 * any dataset (codes, links, addresses, evidence, visitors' emails, client hashes, birth years);
 * anonymous surveys only as unlocked totals (locked rounds: no numbers; no per-person rows or
 * completions; the segment never applies); attributed survey answers filtered by the segment; the
 * row cap; the export log row (no data; a failed log sends nothing); points off; old URLs.
 */
import ExcelJS from "exceljs";
import { strFromU8, unzipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { checkSheetSizes, MAX_SHEET_ROWS, ReportTooBigError } from "@/lib/analytics/report/types";
import { sheetCsv, xlsxText } from "@/lib/analytics/report/write";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { Redemption } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import type { SurveyInput } from "@/lib/surveys/rules";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({ getUserStore: async () => ctx.store, getOwnerReader: () => ctx.store, getPointsWriter: async () => ctx.store, getAdminDeps: async () => ({ store: ctx.store, slack: null }) }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const { GET: reportGET } = await import("@/app/admin/export/report/route");
const { GET: kudosGET } = await import("@/app/admin/export/route");
const { GET: ledgerGET } = await import("@/app/admin/export/ledger/route");
const { GET: redemptionsGET } = await import("@/app/admin/export/redemptions/route");
const { GET: spendGET } = await import("@/app/admin/export/spend/route");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const MAYA = "maya.cohen@example.com";
const NOA = "noa.shapiro@example.com";
const DAN = "daniel.levi@example.com";
const OMAR = "omar.haddad@example.com";
const DAY = 86_400_000;
const PRIVATE = ["742 Evergreen Terrace", "90210-PRIVATE", "+1-555-0100", "GIFT-CODE-SECRET", "https://track.example.com/secret", "https://evidence.example.com/proof", "claims/", "0d9a1f8e-1111-4222-8333-444455556666", "proof.png", "visitor.secret@example.com", "client-hash-secret", "1990", "SECRET TEXT ANSWER", "my private claim note"];
const get = (query: string) => reportGET(new Request(`https://kudos.example.com/admin/export/report?${query}`));
const who = (email: string) => ctx.store.people.find((p) => p.email === email)!;

async function workbookOf(res: Response) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await res.arrayBuffer());
  return wb;
}
/** Every cell of every sheet as text (for "never in any dataset" checks). */
async function allText(): Promise<string> {
  const res = await get("range=all&format=csv");
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
  return Object.values(files).map((f) => strFromU8(f)).join("\n");
}
function surveyRows(csv: string): Record<string, string>[] {
  const [header, ...lines] = parseCsv(csv);
  return lines.map((cells) => Object.fromEntries(header!.map((h, i) => [h, cells[i] ?? ""])));
}
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endCell = () => {
    row.push(cell);
    cell = "";
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") endCell();
    else if (ch === "\n") {
      endCell();
      rows.push(row);
      row = [];
    } else if (ch !== "\r") cell += ch;
  }
  if (cell || row.length) {
    endCell();
    rows.push(row);
  }
  return rows;
}

const surveyInput = (over: Partial<SurveyInput> = {}): SurveyInput => ({
  kind: "custom",
  title: "Team pulse",
  intro: "",
  anonymity: "anonymous",
  audience: "everyone",
  cadence: null,
  cadenceDay: null,
  onboardingDay: null,
  opensAt: null,
  closeAfterDays: 7,
  announce: false,
  questions: [
    { type: "scale", prompt: "Noticed?", options: [], required: true, category: null },
    { type: "text", prompt: "Anything else?", options: [], required: false, category: null },
  ],
  ...over,
});
async function survey(over: Partial<SurveyInput>, key: string, answers: { email: string; scale: number; text?: string }[], close: boolean) {
  const id = await ctx.store.saveSurvey(null, surveyInput(over));
  await ctx.store.setSurveyStatus(id, "live");
  const now = ctx.store.now();
  const round = (await ctx.store.openSurveyRound({ surveyId: id, roundKey: key, personId: null, opensAt: new Date(now.getTime() - DAY), closesAt: new Date(now.getTime() + 6 * DAY) })).round;
  const q = (await ctx.store.getSurvey(id))!.questions;
  for (const [i, a] of answers.entries()) {
    await ctx.store.inviteToSurveyRound(round.id, who(a.email).id);
    await ctx.store.submitSurveyResponse({ roundId: round.id, personId: who(a.email).id, answers: { [q[0]!.id]: a.scale, [q[1]!.id]: a.text ?? null }, requestKey: `report-key-${round.id}-${i}` });
  }
  if (close) await ctx.store.closeSurveyRound(round.id);
  return { id, round };
}

beforeEach(async () => {
  const now = new Date();
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), now, { kudosChannelId: "C0KUDOS" });
  ctx.store.now = () => now;
  ctx.store.surveys = [];
  ctx.user = OWNER;
  const maya = who(MAYA).id;
  const noa = who(NOA).id;
  // Birthdays: month and day only; Noa turned her birthday post off.
  ctx.store.celebrations = [
    { personId: maya, kind: "birthday", month: 3, day: 14, year: null },
    { personId: noa, kind: "birthday", month: 7, day: 2, year: null },
    { personId: maya, kind: "work_anniversary", month: 4, day: 2, year: 2017 },
  ];
  await ctx.store.setCelebrationPrefsFor(noa, { birthdayPost: false });
  // A kudos whose message a spreadsheet would run as a formula.
  ctx.store.kudos.push({ id: "k-formula", giverId: maya, recipientIds: [noa], templateId: null, message: '=HYPERLINK("http://evil.example.com","click")', source: "modal", contextPermalink: null, slackChannelId: null, slackMessageTs: null, createdAt: new Date(now.getTime() - 3_600_000) });
  // A redemption with a full address, a tracking link and a gift card code.
  const r: Redemption = {
    id: "r-private",
    personId: maya,
    prizeId: ctx.store.prizes[0]!.id,
    denominationId: null,
    variantId: null,
    prizeName: "Hoodie",
    optionLabel: null,
    points: 100,
    stockReserved: false,
    status: "shipped",
    shipping: { name: "Maya Cohen", line1: "742 Evergreen Terrace", line2: null, city: "Springfield", region: null, postalCode: "90210-PRIVATE", country: "US", phone: "+1-555-0100" },
    trackingUrl: "https://track.example.com/secret",
    adminNote: null,
    provider: "manual",
    providerRef: null,
    providerStatus: null,
    providerMessage: null,
    providerUpdatedAt: null,
    requestedAt: new Date(now.getTime() - 2 * 3_600_000),
    approvedAt: null,
    orderedAt: null,
    shippedAt: null,
    deliveredAt: null,
    declinedAt: null,
    cancelledAt: null,
  };
  ctx.store.redemptions.push(r);
  ctx.store.giftCardCodes.set("r-private", "GIFT-CODE-SECRET");
  // A challenge claim with evidence and a note.
  const challenge = await ctx.store.saveChallenge(null, { title: "Steps", description: "", evidence: "optional", evidencePrompt: "", audience: "everyone", startsAt: null, endsAt: null, maxClaimsPerPerson: 5, announce: false, postCompletions: false });
  await ctx.store.setChallengeStatus(challenge, "live");
  await ctx.store.submitChallengeClaim({ challengeId: challenge, personId: noa, note: "my private claim note", evidenceUrl: "https://evidence.example.com/proof", evidencePath: `claims/${noa}/0d9a1f8e-1111-4222-8333-444455556666.png`, evidenceName: "proof.png", requestKey: "report-claim-key-1" });
  // An approved visitor note with the visitor's email and the client hash.
  ctx.store.qrRecognitions.push({
    id: "qr-note-1",
    qrCodeId: "qr-1",
    mode: "external",
    giverId: null,
    submitterName: "Dana Visitor",
    submitterOrg: "Acme",
    submitterEmail: "visitor.secret@example.com",
    message: "Thanks for the warm welcome!",
    recipientIds: [maya],
    status: "approved",
    moderatedBy: OWNER.email,
    moderatedByPersonId: null,
    moderatedAt: new Date(now.getTime() - 3_600_000),
    note: null,
    kudosId: null,
    slackChannelId: null,
    slackMessageTs: null,
    clientHash: "client-hash-secret",
    createdAt: new Date(now.getTime() - 2 * 3_600_000),
    requestKey: "qr-form-key-1",
  });
});

describe("who can download", () => {
  it("members and anon get 403 and nothing is logged", async () => {
    ctx.user = as(NOA);
    expect((await get("format=csv")).status).toBe(403);
    ctx.user = null;
    expect((await get("format=csv")).status).toBe(403);
    expect(ctx.store.exportLog).toEqual([]);
  });

  it("the report form with every dataset unticked is refused; an API call without datasets gets them all", async () => {
    const res = await get("range=3m&fromForm=1&format=csv");
    expect(res.status).toBe(400);
    expect(await res.text()).toBe("Pick at least one dataset.");
    expect(ctx.store.exportLog).toEqual([]);
    expect((await get("range=3m&fromForm=1&format=csv&datasets=people")).status).toBe(200);
    expect((await get("range=3m&format=xlsx")).status).toBe(200);
    expect(ctx.store.exportLog.map((e) => e.datasets.length)).toEqual([1, 8]);
  });

  it("bad requests say why (400) and log nothing", async () => {
    expect((await get("datasets=secrets")).status).toBe(400);
    expect(await (await get("from=2026-11-30&to=2026-11-01")).text()).toBe("The start date is after the end date.");
    expect((await get("segment=no-such-segment")).status).toBe(400);
    expect(ctx.store.exportLog).toEqual([]);
  });
});

describe("formats", () => {
  it("one dataset as CSV: streamed, no-store, named kudos-report-<range>-<date>.csv", async () => {
    const res = await get("range=3m&datasets=people&format=csv");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="kudos-report-last-3-months-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(res.body).toBeInstanceOf(ReadableStream);
    const text = await res.text();
    expect(text.split("\r\n")[0]).toBe("name,email,active,guest,groups,role,start_date,birthday");
  });

  it("several datasets as CSV: a zip, one CSV each", async () => {
    const res = await get("range=all&datasets=people,kudos,surveys&format=csv");
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toMatch(/kudos-report-all-time-.*\.zip"/);
    expect(Object.keys(unzipSync(new Uint8Array(await res.arrayBuffer()))).sort()).toEqual(["kudos.csv", "people.csv", "surveys.csv"]);
  });

  it("Excel: it opens, one sheet per dataset, a frozen header, real dates, formulas stored as text", async () => {
    const res = await get("range=all");
    expect(res.headers.get("content-type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const wb = await workbookOf(res);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["People", "Kudos", "Points ledger", "Redemptions", "Awards given", "Challenge claims", "QR recognitions", "Surveys"]);
    const kudos = wb.getWorksheet("Kudos")!;
    expect(kudos.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(kudos.getRow(1).getCell(1).value).toBe("created_at_utc");
    const header = (kudos.getRow(1).values as unknown[]).slice(1);
    const dateCol = header.indexOf("local_date") + 1;
    const messageCol = header.indexOf("message") + 1;
    let formulaRow: ExcelJS.Row | undefined;
    kudos.eachRow((row, n) => {
      if (n > 1 && String(row.getCell(messageCol).value).includes("HYPERLINK")) formulaRow = row;
    });
    expect(formulaRow!.getCell(dateCol).value).toBeInstanceOf(Date);
    expect(formulaRow!.getCell(messageCol).value).toBe(`'=HYPERLINK("http://evil.example.com","click")`);
    expect(formulaRow!.getCell(messageCol).type).toBe(ExcelJS.ValueType.String);
    const people = wb.getWorksheet("People")!;
    const startCol = (people.getRow(1).values as unknown[]).indexOf("start_date");
    let mayaStart: unknown;
    people.eachRow((row) => {
      if (row.getCell(2).value === MAYA) mayaStart = row.getCell(startCol).value;
    });
    expect(mayaStart).toEqual(new Date(Date.UTC(2017, 3, 2)));
  });

  it("CSV neutralizes formulas too", async () => {
    const text = await (await get("range=all&datasets=kudos&format=csv")).text();
    expect(text).toContain(`"'=HYPERLINK(""http://evil.example.com"",""click"")"`);
    expect(xlsxText("+SUM(A1)")).toBe("'+SUM(A1)");
    expect(xlsxText("@cmd")).toBe("'@cmd");
    expect(xlsxText("-2+3")).toBe("'-2+3");
  });
});

describe("privacy", () => {
  it("no codes, links, addresses, evidence, visitors' emails, client hashes, birth years or anonymous answers in any dataset", async () => {
    await survey({}, "once", [{ email: MAYA, scale: 4, text: "SECRET TEXT ANSWER" }, { email: NOA, scale: 5 }, { email: DAN, scale: 3 }], true);
    const text = await allText();
    for (const secret of PRIVATE) expect(text, secret).not.toContain(secret);
    // What is there: the visitor's name and organization, the city and country as today.
    expect(text).toContain("Dana Visitor");
    expect(text).toContain("Acme");
    expect(text).toContain("Springfield");
  });

  it("people: birthdays as MM-DD only, and only while their birthday post is on", async () => {
    const rows = surveyRows(await (await get("range=all&datasets=people&format=csv")).text());
    expect(rows.find((r) => r.email === MAYA)).toMatchObject({ birthday: "03-14", start_date: "2017-04-02" });
    expect(rows.find((r) => r.email === NOA)!.birthday).toBe("");
    expect(rows.find((r) => r.email === OWNER.email)?.role ?? "owner").toBe("owner");
  });
});

describe("surveys and anonymity", () => {
  it("a locked anonymous round says locked and has no numbers; nothing per person", async () => {
    await survey({ title: "Open pulse" }, "once", [{ email: MAYA, scale: 4 }, { email: NOA, scale: 5 }, { email: DAN, scale: 3 }], false);
    const rows = surveyRows(await (await get("range=all&datasets=surveys&format=csv")).text());
    expect(rows[0]).toMatchObject({ row_type: "note" });
    const mine = rows.filter((r) => r.survey === "Open pulse");
    expect(mine).toEqual([expect.objectContaining({ results: "locked (not closed yet)", row_type: "round", count: "", answered: "", completed: "", person: "" })]);
  });

  it("a closed round with too few responses stays locked", async () => {
    await survey({ title: "Small pulse" }, "once", [{ email: MAYA, scale: 4 }, { email: NOA, scale: 5 }], true);
    const rows = surveyRows(await (await get("range=all&datasets=surveys&format=csv")).text()).filter((r) => r.survey === "Small pulse");
    expect(rows).toEqual([expect.objectContaining({ results: "locked (not enough responses yet)", count: "", completed: "" })]);
  });

  it("an unlocked anonymous round: totals and a completion count only; the segment never applies", async () => {
    await survey({ title: "Closed pulse" }, "once", [{ email: MAYA, scale: 4, text: "SECRET TEXT ANSWER" }, { email: NOA, scale: 5 }, { email: DAN, scale: 4 }], true);
    const group = await ctx.store.saveGroup(null, { name: "Just Maya", memberIds: [who(MAYA).id] });
    const all = surveyRows(await (await get("range=all&datasets=surveys&format=csv")).text()).filter((r) => r.survey === "Closed pulse");
    expect(all.map((r) => r.row_type)).toEqual(["round", ...Array(all.length - 1).fill("total")]);
    expect(all[0]).toMatchObject({ results: "unlocked", count: "3", completed: "3" });
    expect(all.every((r) => r.person === "" && r.person_email === "" && r.submitted_at_utc === "")).toBe(true);
    expect(all.find((r) => r.question === "Noticed?" && r.answer === "4")).toMatchObject({ count: "2" });
    expect(all.find((r) => r.question === "Anything else?")).toMatchObject({ answer: "written answers", count: "1" });
    const segmented = surveyRows(await (await get(`range=all&datasets=surveys&format=csv&groups=${group}`)).text()).filter((r) => r.survey === "Closed pulse");
    expect(segmented).toEqual(all);
  });

  it("an attributed survey exports each person's answers, filtered by the segment", async () => {
    await survey({ title: "Named check-in", anonymity: "attributed" }, "once", [{ email: MAYA, scale: 4, text: "More pairing" }, { email: NOA, scale: 2 }], false);
    const group = await ctx.store.saveGroup(null, { name: "Just Maya", memberIds: [who(MAYA).id] });
    const everyone = surveyRows(await (await get("range=all&datasets=surveys&format=csv")).text()).filter((r) => r.survey === "Named check-in" && r.row_type === "answer");
    expect([...new Set(everyone.map((r) => r.person_email))].sort()).toEqual([MAYA, NOA]);
    const segmented = surveyRows(await (await get(`range=all&datasets=surveys&format=csv&groups=${group}`)).text()).filter((r) => r.survey === "Named check-in" && r.row_type === "answer");
    expect([...new Set(segmented.map((r) => r.person_email))]).toEqual([MAYA]);
    expect(segmented.find((r) => r.question === "Anything else?")!.answer).toBe("More pairing");
  });
});

describe("what falls in the range", () => {
  it("visitor notes by when they were shared (approved), like the Analytics tile", async () => {
    const note = ctx.store.qrRecognitions.find((n) => n.id === "qr-note-1")!;
    const day = 86_400_000;
    const now = ctx.store.now().getTime();
    // Sent 40 days ago, approved an hour ago: in "Last 4 weeks".
    note.createdAt = new Date(now - 40 * day);
    note.moderatedAt = new Date(now - 3_600_000);
    let rows = surveyRows(await (await get("range=4w&datasets=qr&format=csv")).text());
    expect(rows.filter((r) => r.from_type === "visitor").map((r) => r.from)).toEqual(["Dana Visitor"]);
    // Sent an hour ago but approved 40 days ago can't happen; approved 40 days ago: out of range.
    note.createdAt = new Date(now - 41 * day);
    note.moderatedAt = new Date(now - 40 * day);
    rows = surveyRows(await (await get("range=4w&datasets=qr&format=csv")).text());
    expect(rows.filter((r) => r.from_type === "visitor")).toEqual([]);
  });

  it("survey rounds open at any point in the range, not only those that opened in it", async () => {
    const { round } = await survey({ title: "Long pulse" }, "once", [{ email: MAYA, scale: 4 }], false);
    // Opened 60 days ago, closes in 10 days: open during "Last 4 weeks".
    round.opensAt = new Date(ctx.store.now().getTime() - 60 * DAY);
    ctx.store.surveyRounds.find((r) => r.id === round.id)!.opensAt = round.opensAt;
    const rows = surveyRows(await (await get("range=4w&datasets=surveys&format=csv")).text()).filter((r) => r.survey === "Long pulse");
    expect(rows).toEqual([expect.objectContaining({ row_type: "round", results: "locked (not closed yet)" })]);
    // Closed before the range started: left out.
    const stored = ctx.store.surveyRounds.find((r) => r.id === round.id)!;
    stored.closesAt = new Date(ctx.store.now().getTime() - 50 * DAY);
    stored.closedAt = new Date(ctx.store.now().getTime() - 50 * DAY);
    const after = surveyRows(await (await get("range=4w&datasets=surveys&format=csv")).text()).filter((r) => r.survey === "Long pulse");
    expect(after).toEqual([]);
  });
});

describe("segments, caps and points off", () => {
  it("datasets follow the segment (giver or recipient for kudos; the person for claims)", async () => {
    const group = await ctx.store.saveGroup(null, { name: "Omar", memberIds: [who(OMAR).id] });
    const kudos = surveyRows(await (await get(`range=all&datasets=kudos&format=csv&groups=${group}`)).text());
    const omar = who(OMAR);
    const name = omar.realName ?? omar.displayName;
    expect(kudos.length).toBeGreaterThan(0);
    expect(kudos.every((k) => k.giver === name || (k.recipients ?? "").split("; ").includes(name))).toBe(true);
    const claims = surveyRows(await (await get(`range=all&datasets=challenges&format=csv&groups=${group}`)).text());
    expect(claims).toEqual([]);
  });

  it("refuses a sheet over 100,000 rows with a clear 'narrow the range' error", () => {
    const sheet = { dataset: "kudos" as const, name: "Kudos", columns: ["a"], rows: Array.from({ length: MAX_SHEET_ROWS + 1 }, () => [null]) };
    expect(() => checkSheetSizes([sheet])).toThrow(ReportTooBigError);
    expect(() => checkSheetSizes([sheet])).toThrow(/Narrow the range or pick a segment/);
    expect(() => checkSheetSizes([{ ...sheet, rows: sheet.rows.slice(1) }])).not.toThrow();
    expect(sheetCsv({ ...sheet, rows: [["=1+1"]] })).toBe("a\r\n'=1+1\r\n");
  });

  it("points off: no points columns, and the ledger and redemptions aren't offered", async () => {
    ctx.store.settings.pointsEnabled = false;
    expect((await get("datasets=ledger&format=csv")).status).toBe(400);
    const wb = await workbookOf(await get("range=all"));
    expect(wb.worksheets.map((w) => w.name)).toEqual(["People", "Kudos", "Awards given", "Challenge claims", "QR recognitions", "Surveys"]);
    for (const name of ["Kudos", "Awards given", "Challenge claims"]) expect((wb.getWorksheet(name)!.getRow(1).values as unknown[]).join(",")).not.toMatch(/point/i);
  });
});

describe("the export log", () => {
  it("every download writes one row: who, datasets, format, filters and rows, never data", async () => {
    const group = await ctx.store.saveGroup(null, { name: "Omar", memberIds: [who(OMAR).id] });
    await get(`range=6m&datasets=people,kudos&format=xlsx&groups=${group}`);
    await get("from=2026-01-01&to=2026-06-30&datasets=people&format=csv");
    const log = await ctx.store.listExportLog({ limit: 20 });
    expect(log).toHaveLength(2);
    const [csvRow, xlsxRow] = [log.find((e) => e.format === "csv")!, log.find((e) => e.format === "xlsx")!];
    expect(xlsxRow).toMatchObject({ adminEmail: OWNER.email, datasets: ["people", "kudos"], filters: { range: "6m", groups: [group], to: expect.any(String) } });
    expect(csvRow).toMatchObject({ datasets: ["people"], filters: { range: "custom", from: "2026-01-01", to: "2026-06-30" } });
    expect(xlsxRow.rowCount).toBeGreaterThan(0);
    expect(JSON.stringify(log)).not.toMatch(/HYPERLINK|maya\.cohen|Dana/);
  });

  it("if the log can't be written, nothing is downloaded", async () => {
    ctx.store.logExport = async () => {
      throw new Error("db down");
    };
    const res = await get("datasets=people&format=csv");
    expect(res.status).toBe(500);
    expect(await res.text()).toMatch(/couldn't be recorded/);
  });
});

describe("the old export URLs still work", () => {
  it("kudos, ledger, redemptions and spend CSVs for admins (403 for members)", async () => {
    for (const [route, header] of [
      [() => kudosGET(new Request("https://kudos.example.com/admin/export?range=3m")), "created_at_utc,local_date,giver,giver_email,recipients,recipient_emails,type,message,source"],
      [() => ledgerGET(), "created_at_utc,local_date,kind,person,person_email,amount,giver,giver_email,kudos_id,redemption_id,reason,created_by,source,source_id,source_label"],
      [() => redemptionsGET(), "requested_at_utc,local_date,status,person,person_email,prize,option,points,estimated_usd"],
      [() => spendGET(), "month,ordered_on,kind,gift"],
    ] as const) {
      const res = await route();
      expect(res.status).toBe(200);
      expect((await res.text()).startsWith(header)).toBe(true);
    }
    ctx.user = as(NOA);
    expect((await kudosGET(new Request("https://kudos.example.com/admin/export"))).status).toBe(403);
  });
});
