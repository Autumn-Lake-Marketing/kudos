/** Short admin wording for a code (pure). */
import type { KudosGroup, QrCode } from "@/lib/domain/types";

/** "Everyone", "Front desk, Sales", "3 people". */
export function scopeSummary(code: Pick<QrCode, "scope" | "groupIds" | "personIds">, groups: readonly Pick<KudosGroup, "id" | "name">[]): string {
  if (code.scope === "everyone") return "Everyone";
  if (code.scope === "people") return `${code.personIds.length} ${code.personIds.length === 1 ? "person" : "people"}`;
  const names = groups.filter((g) => code.groupIds.includes(g.id)).map((g) => g.name);
  return names.length > 0 ? names.join(", ") : "No groups (they were deleted)";
}
