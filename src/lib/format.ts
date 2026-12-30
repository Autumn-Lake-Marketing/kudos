const formatters = new Map<string, Intl.DateTimeFormat>();

function fmt(timeZone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${timeZone}|${JSON.stringify(options)}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, ...options });
    formatters.set(key, f);
  }
  return f;
}

export function formatDate(date: Date, timeZone: string): string {
  return fmt(timeZone, { month: "short", day: "numeric", year: "numeric" }).format(date);
}

export function formatDateTime(date: Date, timeZone: string): string {
  return fmt(timeZone, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(date);
}

/** "just now", "3 hours ago", "2 days ago", then a date. */
export function timeAgo(date: Date, now: Date, timeZone: string): string {
  const minutes = Math.round((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} ${days === 1 ? "day" : "days"} ago`;
  return formatDate(date, timeZone);
}

export function percent(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}
