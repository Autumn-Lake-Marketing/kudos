/**
 * The one GIF a Coach announcement draft may carry (`gif_url`): the bot's link, never searched or
 * picked by Kudos. It must be https on a GIF service's media host (media*.giphy.com, i.giphy.com,
 * media*.tenor.com, static.klipy.com), at most 2,048 characters, with no credentials or port, and
 * the host must answer it as image/gif or image/webp (a HEAD request, 3 s, no redirects followed).
 * The table's check (kudos_coach_drafts_gif_check) repeats the URL rules; the admin can remove or
 * replace it before approving, and the approved post shows it as a Slack image block.
 */

export const MAX_GIF_URL = 2048;
/**
 * media.giphy.com, media0–4.giphy.com, i.giphy.com, media.tenor.com, media1.tenor.com,
 * static.klipy.com, right after "https://" and before the path: the same pattern as the table's
 * check (kudos_coach_drafts.gif_url), on the URL as sent (lowercase, no credentials, no port).
 */
export const GIF_URL_PATTERN = /^https:\/\/(media[0-9]*\.giphy\.com|i\.giphy\.com|media[0-9]*\.tenor\.com|static\.klipy\.com)\/[^\s]*$/;
export const GIF_CONTENT_TYPES: readonly string[] = ["image/gif", "image/webp"];
export const GIF_CHECK_TIMEOUT_MS = 3000;

export const GIF_RULE_TEXT = "an https link to a GIF on media.giphy.com, i.giphy.com, media.tenor.com or static.klipy.com";

/** Why this URL can't be a draft's GIF (without loading it), or null. */
export function gifUrlProblem(url: string): string | null {
  if (typeof url !== "string" || url.length === 0 || url.length > MAX_GIF_URL || /\s/.test(url)) return `The GIF must be ${GIF_RULE_TEXT} (up to ${MAX_GIF_URL.toLocaleString("en-US")} characters)`;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return `The GIF must be ${GIF_RULE_TEXT}`;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port || !GIF_URL_PATTERN.test(url)) return `The GIF must be ${GIF_RULE_TEXT}`;
  return null;
}

/**
 * The URL's rules, then a HEAD request: a 2xx answer whose content type is image/gif or
 * image/webp. Redirects aren't followed (a redirect is refused), nothing is sent but the request
 * line, and the body is never read. Never throws.
 */
export async function checkGifUrl(url: string, fetchImpl: typeof fetch = fetch): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const problem = gifUrlProblem(url);
  if (problem) return { ok: false, error: problem };
  let res: Response;
  try {
    res = await fetchImpl(url, { method: "HEAD", redirect: "manual", headers: { accept: "image/gif, image/webp" }, signal: AbortSignal.timeout(GIF_CHECK_TIMEOUT_MS) });
  } catch {
    return { ok: false, error: "Couldn't load the GIF to check it. Try again, or leave it out" };
  }
  if (res.status < 200 || res.status > 299) return { ok: false, error: `The GIF link didn't load (HTTP ${res.status})` };
  const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (!GIF_CONTENT_TYPES.includes(type)) return { ok: false, error: "The GIF link isn't a GIF or WebP image" };
  return { ok: true, url };
}

/** The image's alt text in Slack: the draft's title, else "GIF". */
export function gifAltText(draft: { title: string | null }): string {
  const title = draft.title?.trim();
  return title ? [...title].slice(0, 200).join("") : "GIF";
}
