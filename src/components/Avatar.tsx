import type { Person } from "@/lib/domain/types";

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "")).toUpperCase();
}

export function Avatar({ person, size = 32 }: { person: Pick<Person, "displayName" | "realName" | "avatarUrl">; size?: number }) {
  const name = person.realName ?? person.displayName;
  if (person.avatarUrl) {
    // eslint-disable-next-line @next/next/no-img-element -- Slack avatars come from many hosts.
    return <img className="avatar" src={person.avatarUrl} alt="" width={size} height={size} />;
  }
  return (
    <span className="avatar initials" style={{ width: size, height: size, fontSize: size * 0.4 }} aria-hidden="true">
      {initials(name)}
    </span>
  );
}
