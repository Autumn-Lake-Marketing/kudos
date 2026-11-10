/** CSV exports of the points ledger and redemptions (admins only). Gift-card codes are never included. */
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
] as const;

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
  "ship_name",
  "ship_line1",
  "ship_line2",
  "ship_city",
  "ship_region",
  "ship_postal_code",
  "ship_country",
  "ship_phone",
  "tracking_url",
  "admin_note",
  "provider",
  "provider_ref",
] as const;

function names(people: Person[]) {
  const byId = new Map(people.map((p) => [p.id, p]));
  return {
    name: (id: string | null) => (id ? (byId.get(id)?.realName ?? byId.get(id)?.displayName ?? "Unknown") : ""),
    email: (id: string | null) => (id ? (byId.get(id)?.email ?? "") : ""),
  };
}

const iso = (d: Date | null) => (d ? d.toISOString() : "");
const rows = (lines: (string | number | null)[][]) => `${lines.map((l) => l.map(csvCell).join(",")).join("\r\n")}\r\n`;

export function ledgerToCsv(ledger: LedgerEntry[], people: Person[], timeZone: string): string {
  const { name, email } = names(people);
  const sorted = [...ledger].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  return rows([
    [...LEDGER_COLUMNS],
    ...sorted.map((e) => [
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
    ]),
  ]);
}

export function redemptionsToCsv(redemptions: Redemption[], people: Person[], dollarsPerPoint: number, timeZone: string): string {
  const { name, email } = names(people);
  const sorted = [...redemptions].sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime() || a.id.localeCompare(b.id));
  return rows([
    [...REDEMPTION_COLUMNS],
    ...sorted.map((r) => {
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
        s?.line1 ?? null,
        s?.line2 ?? null,
        s?.city ?? null,
        s?.region ?? null,
        s?.postalCode ?? null,
        s?.country ?? null,
        s?.phone ?? null,
        r.trackingUrl,
        r.adminNote,
        r.provider,
        r.providerRef,
      ];
    }),
  ]);
}
