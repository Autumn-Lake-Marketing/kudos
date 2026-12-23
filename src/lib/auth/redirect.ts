/** Stand-in origin for checking a relative path; any fixed origin works, it never leaves here. */
const CHECK_ORIGIN = "https://kudos.invalid";

/**
 * Only allow same-site relative paths after sign-in (no open redirects). URL parsing drops tabs
 * and newlines and treats `\` like `/`, so "/\n/evil.example" would become "//evil.example":
 * anything with a control character, whitespace or a backslash is refused outright, and what's
 * left must still resolve to this site, and the normalized path must not start with "//" (a
 * protocol-relative URL). Returns the path, query and hash only.
 */
export function safeNextPath(next: string | null | undefined, fallback = "/"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return fallback;
  if (/[\u0000-\u001F\u007F\s\\]/.test(next)) return fallback;
  let url: URL;
  try {
    url = new URL(next, CHECK_ORIGIN);
  } catch {
    return fallback;
  }
  if (url.origin !== CHECK_ORIGIN) return fallback;
  const path = `${url.pathname}${url.search}${url.hash}`;
  // Dot segments can collapse into "//host" ("/.//evil", "/%2e%2e//evil"): refuse that too.
  return path.startsWith("//") ? fallback : path;
}
