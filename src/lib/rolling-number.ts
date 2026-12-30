export interface RollingParts {
  prefix: string;
  value: number;
  suffix: string;
  format: { useGrouping: boolean; minimumFractionDigits: number; maximumFractionDigits: number };
}

/**
 * Splits a number as it reads on the page ("1,250", "42%", "$1,204.50", "−$3.00") into what
 * NumberFlow needs to end on exactly that text. Null when it isn't one plain number ("Unlimited",
 * "3 of 5", "12:30"), or when formatting the parts wouldn't give the same text back.
 */
export function rollingParts(text: string): RollingParts | null {
  const match = /^([^\d.,]*)(\d[\d,]*)(\.\d+)?([^\d.,]*)$/.exec(text);
  if (!match) return null;
  const [, prefix, whole, fraction = "", suffix] = match as unknown as [string, string, string, string | undefined, string];
  const digits = Math.max(0, fraction.length - 1);
  const value = Number(whole.replaceAll(",", "") + fraction);
  const format = { useGrouping: whole.includes(","), minimumFractionDigits: digits, maximumFractionDigits: digits };
  return prefix + new Intl.NumberFormat("en-US", format).format(value) + suffix === text ? { prefix, value, suffix, format } : null;
}
