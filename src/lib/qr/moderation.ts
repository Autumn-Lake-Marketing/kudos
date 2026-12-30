/**
 * QR notes after they're sent: the moderators' DMs (every one remembered, so all are redrawn after
 * a decision), a decision (from a Slack button or the QR inbox) through kudos_qr_moderate(), which
 * locks the note (a second click gets acted = false and who decided), then what an approval sends:
 * a visitor's note becomes a card in the kudos channel (its ts saved once) and a DM to each
 * recipient; a teammate's note (moderated internal code) is a kudos, announced like any other.
 * Nothing is posted for rejected or spam notes. Who may moderate is checked before any write: an
 * owner, or a counted admin / super admin with an email, never the teammate who sent it (the
 * database checks the role and the sender again). Slack failures are collected, never thrown.
 */
import { appTimezone } from "@/lib/config";
import type { KudosStore } from "@/lib/data/store";
import type { Kudos, Person, QrRecognition } from "@/lib/domain/types";
import { announceKudos } from "@/lib/kudos/give";
import { listRedemptionAdmins } from "@/lib/redemptions/notify";
import type { SlackClient } from "@/lib/slack/client";
import { qrModeratorMessage, visitorCard, visitorDm } from "@/lib/slack/qr-messages";

export interface QrDeps {
  store: KudosStore;
  slack: SlackClient;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Who gets the DMs: owners and counted admins / super admins in Slack, never the teammate who sent it. */
export async function qrModerators(store: KudosStore, senderId: string | null): Promise<Person[]> {
  return (await listRedemptionAdmins(store)).filter((p) => p.id !== senderId);
}

async function peopleOf(store: KudosStore, ids: readonly string[]): Promise<Person[]> {
  return (await Promise.all(ids.map((id) => store.getPerson(id)))).filter((p): p is Person => p !== null);
}

async function messageFor(store: KudosStore, r: QrRecognition) {
  const [code, recipients, giver, moderator] = await Promise.all([
    store.getQrCode(r.qrCodeId),
    peopleOf(store, r.recipientIds),
    r.giverId ? store.getPerson(r.giverId) : Promise.resolve(null),
    r.moderatedByPersonId ? store.getPerson(r.moderatedByPersonId) : Promise.resolve(null),
  ]);
  return qrModeratorMessage(r, { code, recipients, giver, moderator });
}

/** After a new note: a DM to each moderator, each remembered for the redraw. */
export async function notifyQrModerators(deps: QrDeps, r: QrRecognition): Promise<{ sent: number; errors: string[] }> {
  const result = { sent: 0, errors: [] as string[] };
  const moderators = await qrModerators(deps.store, r.giverId);
  if (moderators.length === 0) result.errors.push("no admin is linked to Slack");
  const message = await messageFor(deps.store, r);
  for (const m of moderators) {
    try {
      const posted = await deps.slack.postMessage({ channel: m.slackUserId!, ...message });
      result.sent += 1;
      try {
        await deps.store.saveQrAdminMessage({ recognitionId: r.id, channel: posted.channel, ts: posted.ts });
      } catch (error) {
        result.errors.push(`remember ${m.slackUserId}: ${errorText(error)}`);
      }
    } catch (error) {
      result.errors.push(`dm ${m.slackUserId}: ${errorText(error)}`);
    }
  }
  // Decided while these went out: redraw them all as it is now.
  const now = await deps.store.getQrRecognition(r.id);
  if (now && now.status !== r.status) result.errors.push(...(await refreshQrMessages(deps, r.id)).errors);
  return result;
}

/** Redraw every moderator DM about a note as it is now (buttons gone once it's decided). */
export async function refreshQrMessages(deps: QrDeps, id: string): Promise<{ sent: number; errors: string[] }> {
  const result = { sent: 0, errors: [] as string[] };
  const messages = await deps.store.listQrAdminMessages(id);
  for (const m of messages) {
    try {
      // Read right before each update and again after: a redraw never leaves an older state showing.
      let drawn = "";
      for (let attempt = 0; attempt < 5; attempt++) {
        const r = await deps.store.getQrRecognition(id);
        if (!r) return { ...result, errors: ["note not found"] };
        const message = await messageFor(deps.store, r);
        const key = JSON.stringify(message.blocks);
        if (key === drawn) break;
        await deps.slack.updateMessage({ channel: m.channel, ts: m.ts, ...message });
        drawn = key;
      }
      result.sent += 1;
    } catch (error) {
      result.errors.push(`update ${m.channel}: ${errorText(error)}`);
    }
  }
  return result;
}

export type QrDecision = "approve" | "reject" | "spam";

export type QrOutcome =
  /** Someone got there first: nothing changed. */
  | { kind: "already"; recognition: QrRecognition; moderator: Person | null }
  | { kind: "done"; recognition: QrRecognition; kudos: Kudos | null };

/**
 * The decision in the database, for a moderator already identified (never the browser's word).
 * A rule refusal is a PointsRuleError (its own words). Nothing is sent: see afterQrDecision().
 */
export async function decideQr(store: KudosStore, input: { id: string; admin: Person; decision: QrDecision; note: string | null }): Promise<QrOutcome> {
  const actor = input.admin.email?.trim() || input.admin.displayName;
  const done = await store.moderateQr({ recognitionId: input.id, adminPersonId: input.admin.id, decision: input.decision, note: input.note, actor, timeZone: appTimezone() });
  if (!done.acted) {
    const moderator = done.recognition.moderatedByPersonId ? await store.getPerson(done.recognition.moderatedByPersonId) : null;
    return { kind: "already", recognition: done.recognition, moderator };
  }
  return { kind: "done", recognition: done.recognition, kudos: done.kudos };
}

/**
 * Posts an approved visitor note in the kudos channel (once) and DMs each recipient. `dms: false`
 * (the daily run's retry of a failed post): the card only, so nobody is DMed twice.
 */
export async function shareVisitorNote(deps: QrDeps, r: QrRecognition, options: { dms?: boolean } = {}): Promise<string[]> {
  const errors: string[] = [];
  const [settings, recipients] = await Promise.all([deps.store.getSettings(), peopleOf(deps.store, r.recipientIds)]);
  let permalink: string | null = null;
  if (settings.kudosChannelId) {
    try {
      const posted = await deps.slack.postMessage({ channel: settings.kudosChannelId, ...visitorCard(r, recipients) });
      let saved: "yes" | "no" | "other" | "unknown";
      try {
        saved = (await deps.store.setQrPost(r.id, posted.channel, posted.ts)) ? "yes" : "other";
      } catch (error) {
        // The save may have gone through with its reply lost: look before cleaning up.
        errors.push(`save post: ${errorText(error)}`);
        const now = await deps.store.getQrRecognition(r.id).catch(() => undefined);
        saved = now === undefined ? "unknown" : now?.slackMessageTs === posted.ts ? "yes" : now?.slackMessageTs ? "other" : "no";
      }
      if (saved === "other") {
        // Another post was saved first: ours is a duplicate, so it goes (that caller sends the DMs).
        await deps.slack.deleteMessage({ channel: posted.channel, ts: posted.ts }).catch((error: unknown) => errors.push(`delete duplicate: ${errorText(error)}`));
        return errors;
      }
      if (saved === "no") {
        // Not remembered, so the daily run would post it again: this one goes. The DMs still go below.
        await deps.slack.deleteMessage({ channel: posted.channel, ts: posted.ts }).catch((e: unknown) => errors.push(`delete unsaved post ${posted.channel} ${posted.ts}: ${errorText(e)}`));
      } else {
        // Saved, or we can't tell (then it stays: a possible second card beats losing the only one).
        if (saved === "unknown") errors.push(`post ${posted.channel} ${posted.ts} kept; whether it was saved is unknown`);
        permalink = await deps.slack.getPermalink(posted.channel, posted.ts).catch(() => null);
      }
    } catch (error) {
      errors.push(`card: ${errorText(error)}`);
    }
  } else {
    errors.push("no kudos channel set");
  }
  for (const p of options.dms === false ? [] : recipients) {
    if (!p.slackUserId) continue;
    try {
      await deps.slack.postMessage({ channel: p.slackUserId, ...visitorDm(r, permalink) });
    } catch (error) {
      errors.push(`dm ${p.slackUserId}: ${errorText(error)}`);
    }
  }
  return errors;
}

/** Announces a kudos from a QR code (no points, no card picture): the card and the recipients' DMs. */
export async function announceQrKudos(deps: QrDeps, kudos: Kudos): Promise<string[]> {
  const [settings, giver, recipients] = await Promise.all([deps.store.getSettings(), deps.store.getPerson(kudos.giverId), peopleOf(deps.store, kudos.recipientIds)]);
  if (!giver) return ["giver not found"];
  if (!settings.kudosChannelId) return ["no kudos channel set"];
  const result = await announceKudos(deps, { giver, recipients, channelId: settings.kudosChannelId, points: recipients.map(() => 0), cardType: null }, kudos);
  return result.errors;
}

/** The Slack side of a decision: an approval's post and DMs (only for the call that decided), then every moderator DM redrawn. */
export async function afterQrDecision(deps: QrDeps, outcome: QrOutcome): Promise<void> {
  const errors: string[] = [];
  if (outcome.kind === "done" && outcome.recognition.status === "approved") {
    if (outcome.recognition.mode === "external") errors.push(...(await shareVisitorNote(deps, outcome.recognition)));
    else if (outcome.kudos) errors.push(...(await announceQrKudos(deps, outcome.kudos)));
  }
  errors.push(...(await refreshQrMessages(deps, outcome.recognition.id)).errors);
  if (errors.length > 0) console.error("QR decision Slack errors", outcome.recognition.id, errors);
}

/** "Already approved by Dana Lee. Nothing changed." */
export function alreadyDecidedText(r: Pick<QrRecognition, "status" | "moderatedBy">, who: string | null): string {
  const word = r.status === "approved" ? "approved" : r.status === "spam" ? "marked as spam" : "rejected";
  return `Already ${word}${who ? ` by ${who}` : ""}. Nothing changed.`;
}
