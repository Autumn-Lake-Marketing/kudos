/** The GIF switches' defaults and labels (pure; Admin → Settings → GIFs and the bot posts read them). */
import type { AnnouncementKind, GifSettings } from "@/lib/domain/types";

/** The bot's own posts that may carry one curated GIF, in the order Settings lists them. */
export const ANNOUNCEMENT_KINDS: readonly AnnouncementKind[] = ["reminder", "reminder_dm", "recap", "celebrations", "challenges", "surveys"];

export const ANNOUNCEMENT_LABELS: Readonly<Record<AnnouncementKind, string>> = {
  reminder: "Weekly reminder post",
  reminder_dm: "Weekly reminder DMs",
  recap: "Weekly recap",
  celebrations: "Birthday and work anniversary posts",
  challenges: "Challenge announcements",
  surveys: "Survey announcements",
};

/** Everything on, as a fresh database has it (kudos_gif_settings' defaults). */
export const DEFAULT_GIF_SETTINGS: GifSettings = {
  gifsEnabled: true,
  matchMessage: true,
  announce: { recap: true, reminder: true, reminder_dm: true, celebrations: true, challenges: true, surveys: true },
  lastAnnouncementGifId: null,
};

export function defaultGifSettings(): GifSettings {
  return { ...DEFAULT_GIF_SETTINGS, announce: { ...DEFAULT_GIF_SETTINGS.announce } };
}

/** Under every curated GIF list in the admin. */
export const GIF_LICENSE_HELP = "Only upload GIFs we have the right to use.";
