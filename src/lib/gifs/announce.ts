/**
 * One curated GIF on the Kudos bot's own posts (the weekly reminder and its DMs, the recap,
 * celebrations, challenge and survey announcements): from the admins' pool
 * (kudos_announcement_gifs), only while that post type's switch is on (Settings → GIFs) and the
 * pool has GIFs, picked at random but never the one used last. Never a GIF service, never a URL
 * off the allowlist; any problem means the post goes out without a GIF.
 */
import type { KudosStore } from "@/lib/data/store";
import type { AnnouncementKind, CuratedGif } from "@/lib/domain/types";
import { isBlockRefusal, type Block, type SlackMessage } from "@/lib/slack/client";
import { curatedCandidates } from "./curated";
import { gifEnv } from "./provider";
import type { GifCandidate, GifEnv } from "./types";

export interface AnnouncementGif {
  id: string;
  url: string;
  alt: string;
}

/** A random one of `gifs`, never `lastId` when there's another to pick. Null for none. */
export function pickAnnouncementGif<T extends { id: string | null }>(gifs: readonly T[], lastId: string | null, random: () => number = Math.random): T | null {
  if (gifs.length === 0) return null;
  const choices = gifs.length > 1 && lastId ? gifs.filter((g) => g.id !== lastId) : [...gifs];
  const pool = choices.length > 0 ? choices : [...gifs];
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]!;
}

/** The GIF as an image block, placed above the post's buttons (or at the end when it has none). */
export function withAnnouncementGif<T extends { blocks?: Block[] }>(message: T, gif: AnnouncementGif | null): T {
  if (!gif || !message.blocks) return message;
  const image: Block = { type: "image", image_url: gif.url, alt_text: gif.alt || "GIF" };
  const blocks = [...message.blocks];
  const actions = blocks.findIndex((b) => b.type === "actions");
  blocks.splice(actions >= 0 ? actions : blocks.length, 0, image);
  return { ...message, blocks };
}

/**
 * The GIF for a post of this kind, or null (its switch off, no pool, an unreadable setting). The
 * pick is remembered so the next post picks another one. Never throws.
 */
export async function announcementGif(
  store: Pick<KudosStore, "getGifSettings" | "listCuratedGifs" | "curatedGifUrl" | "setLastAnnouncementGif">,
  kind: AnnouncementKind,
  options: { env?: GifEnv; random?: () => number } = {},
): Promise<AnnouncementGif | null> {
  try {
    const settings = await store.getGifSettings();
    if (!settings.announce[kind]) return null;
    const pool: GifCandidate[] = curatedCandidates(await store.listCuratedGifs({ kind: "announcement" }), (g: CuratedGif) => store.curatedGifUrl(g), options.env ?? gifEnv());
    const picked = pickAnnouncementGif(pool, settings.lastAnnouncementGifId, options.random);
    if (!picked?.id) return null;
    await store.setLastAnnouncementGif(picked.id).catch(() => undefined);
    return { id: picked.id, url: picked.url, alt: picked.alt ?? "GIF" };
  } catch (error) {
    console.warn("announcement GIF skipped", kind, error instanceof Error ? error.name : typeof error);
    return null;
  }
}

/**
 * Posts with the GIF; if Slack refuses its blocks (e.g. it can't fetch the picture: nothing was
 * posted), posts the same without it. Any other failure (a timeout, an HTTP or server error: it
 * may have gone out) is passed on, never posted twice.
 */
export async function postWithGif(
  slack: { postMessage(message: SlackMessage): Promise<{ channel: string; ts: string }> },
  message: SlackMessage,
  gif: AnnouncementGif | null,
): Promise<{ channel: string; ts: string }> {
  if (!gif) return slack.postMessage(message);
  try {
    return await slack.postMessage(withAnnouncementGif(message, gif));
  } catch (error) {
    if (!isBlockRefusal(error)) throw error;
    console.warn("announcement GIF refused; posting without it", error.code);
    return slack.postMessage(message);
  }
}
