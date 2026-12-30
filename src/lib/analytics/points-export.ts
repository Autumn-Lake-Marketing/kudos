/**
 * CSV exports of the points ledger and redemptions (admins only). Gift-card codes are never
 * included, and neither are street addresses, postal codes or phone numbers.
 */
import type { LedgerEntry, Person, Redemption } from "@/lib/domain/types";
import { dollarsFor } from "@/lib/points/math";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";
import { csvCell } from "./export";

export const LEDGER_COLUMNS = [
  "created_at_utc",
  "local_date",
  "kind",
  "person",
  "person_email",
  "amount",
  "giver",
  "giver_email",
  "kudos_id",
  "redemption_id",
  "reason",
  "created_by",
  // Rewards (kind "reward"): what for ("survey"), its id (a survey round), and "Survey reward: <title>".
  "source",
  "source_id",
  "source_label",
] as const;

/** Labels for reward entries, by entry id (rewardLabels() in src/lib/surveys/ledger.ts). */
export type LedgerLabels = (entries: LedgerEntry[]) => Promise<ReadonlyMap<string, string>>;

export const REDEMPTION_COLUMNS = [
  "requested_at_utc",
  "local_date",
  "status",
  "person",
  "person_email",
  "prize",
  "option",
  "points",
  "estimated_usd",
  "approved_at_utc",
  "ordered_at_utc",
  "shipped_at_utc",
  "delivered_at_utc",
  "declined_at_utc",
  // Shipping: who and where to, roughly (like the admin list). The street, postal code and phone
  // stay on the redemption's page only, never in a file that gets passed around.
  "ship_name",
  "ship_city",
  "ship_country",
  "tracking_url",
  "admin_note",
  "provider",
  "provider_ref",
] as const;

export function names(people: Person[]) {
  const byId = new Map(people.map((p) => [p.id, p]));
  return {
    name: (id: string | null) => (id ? (byId.get(id)?.realName ?? byId.get(id)?.displayName ?? "Unknown") : ""),
    email: (id: string | null) => (id ? (byId.get(id)?.email ?? "") : ""),
  };
}

const iso = (d: Date | null) => (d ? d.toISOString() : "");
const rows = (lines: (string | number | null)[][]) => `${lines.map((l) => l.map(csvCell).join(",")).join("\r\n")}\r\n`;

export function ledgerToCsv(ledger: LedgerEntry[], people: Person[], timeZone: string, labels: ReadonlyMap<string, string> = new Map()): string {
  const sorted = [...ledger].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  return rows([[...LEDGER_COLUMNS]]) + ledgerCsvRows(sorted, people, timeZone, labels);
}

/** Entries / page size for the streamed ledger export. */
export const LEDGER_EXPORT_PAGE = 1000;

/**
 * The ledger CSV a page at a time (oldest first), so a long history is never held in memory or
 * built into one string. Same columns and rows as ledgerToCsv().
 */
export function ledgerCsvStream(
  readPage: (offset: number, limit: number) => Promise<LedgerEntry[]>,
  people: Person[],
  timeZone: string,
  pageSize = LEDGER_EXPORT_PAGE,
  labelsFor?: LedgerLabels,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let offset = 0;
  let started = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!started) {
        started = true;
        controller.enqueue(encoder.encode(rows([[...LEDGER_COLUMNS]])));
        return;
      }
      const page = await readPage(offset, pageSize);
      offset += page.length;
      if (page.length > 0) controller.enqueue(encoder.encode(ledgerCsvRows(page, people, timeZone, labelsFor ? await labelsFor(page) : new Map())));
      if (page.length < pageSize) controller.close();
    },
  });
}

function ledgerCsvRows(entries: LedgerEntry[], people: Person[], timeZone: string, labels: ReadonlyMap<string, string>): string {
  if (entries.length === 0) return "";
  const row = ledgerRowBuilder(people, timeZone);
  return rows(entries.map((e) => row(e, labels)));
}

/** One ledger entry as the LEDGER_COLUMNS cells (shared by the ledger CSV and the report). */
export function ledgerRowBuilder(people: Person[], timeZone: string): (e: LedgerEntry, labels: ReadonlyMap<string, string>) => (string | number | null)[] {
  const { name, email } = names(people);
  return (e, labels) => [
    e.createdAt.toISOString(),
    toIsoDate(zonedDate(e.createdAt, timeZone)),
    e.kind,
    name(e.personId),
    email(e.personId),
    e.amount,
    name(e.giverId),
    email(e.giverId),
    e.kudosId,
    e.redemptionId,
    e.reason,
    e.createdBy,
    e.source ?? null,
    e.sourceId ?? null,
    labels.get(e.id) ?? null,
  ];
}

export function redemptionsToCsv(redemptions: Redemption[], people: Person[], dollarsPerPoint: number, timeZone: string): string {
  const sorted = [...redemptions].sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime() || a.id.localeCompare(b.id));
  const row = redemptionRowBuilder(people, dollarsPerPoint, timeZone);
  return rows([[...REDEMPTION_COLUMNS], ...sorted.map(row)]);
}

/** One redemption as the REDEMPTION_COLUMNS cells (shared by the redemptions CSV and the report). */
export function redemptionRowBuilder(people: Person[], dollarsPerPoint: number, timeZone: string): (r: Redemption) => (string | number | null)[] {
  const { name, email } = names(people);
  return (r) => {
    const s = r.shipping;
    return [
      r.requestedAt.toISOString(),
      toIsoDate(zonedDate(r.requestedAt, timeZone)),
      r.status,
      name(r.personId),
      email(r.personId),
      r.prizeName,
      r.optionLabel,
      r.points,
      dollarsFor(r.points, dollarsPerPoint).toFixed(2),
      iso(r.approvedAt),
      iso(r.orderedAt),
      iso(r.shippedAt),
      iso(r.deliveredAt),
      iso(r.declinedAt),
      s?.name ?? null,
      s?.city ?? null,
      s?.country ?? null,
      r.trackingUrl,
      r.adminNote,
      r.provider,
      r.providerRef,
    ];
  };
}
