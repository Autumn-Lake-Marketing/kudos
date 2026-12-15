import type { Award, AwardGrant, Kudos, KudosType, Person, VisitorRecognition } from "@/lib/domain/types";
import { webEmoji } from "@/lib/awards/web";
import type { FeedEntry } from "@/lib/home/feed";
import { feedGifSrc, publicGifEnv } from "@/lib/gifs/hosts";
import { cardModel } from "@/lib/kudos/card";
import { KudosCard } from "./KudosCard";
import { timeAgo } from "@/lib/format";
import { mrkdwnToPlainText } from "@/lib/slack/mrkdwn";
import { Avatar } from "./Avatar";

export interface KudosContext {
  peopleById: Map<string, Person>;
  peopleBySlackId: Map<string, Person>;
  now: Date;
  timeZone: string;
  /** Kudos cards by type id, with their image URL (a kudos with a card shows it, as in Slack). */
  cards?: Map<string, { type: KudosType; imageUrl: string | null }>;
}

export function buildKudosContext(
  people: Person[],
  timeZone: string,
  now = new Date(),
  cards: { types: KudosType[]; imageUrl: (t: KudosType) => string | null } | null = null,
): KudosContext {
  return {
    peopleById: new Map(people.map((p) => [p.id, p])),
    peopleBySlackId: new Map(people.filter((p) => p.slackUserId).map((p) => [p.slackUserId!, p])),
    now,
    timeZone,
    cards: cards ? new Map(cards.types.map((t) => [t.id, { type: t, imageUrl: cards.imageUrl(t) }])) : undefined,
  };
}

const unknownPerson: Person = {
  id: "unknown",
  slackUserId: null,
  email: null,
  displayName: "Someone",
  realName: null,
  avatarUrl: null,
  title: null,
  isActive: false,
  isBot: false,
};

function names(list: Person[]): string {
  const n = list.map((p) => p.displayName);
  return n.length <= 1 ? (n[0] ?? "") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

/**
 * The GIF the giver picked, under the card: a plain picture from its saved https URL (only on the
 * GIF host allowlist), lazy, no referrer, with "Powered by KLIPY" for a KLIPY GIF.
 */
export function KudosGif({ gif }: { gif: Kudos["gif"] }) {
  const src = gif ? feedGifSrc(gif.url, publicGifEnv()) : null;
  if (!gif || !src) return null;
  return (
    <figure className="kudos-gif">
      {/* eslint-disable-next-line @next/next/no-img-element -- an allowlisted GIF host; next/image would re-host it. */}
      <img src={src} alt={gif.alt?.trim() || "GIF"} loading="lazy" referrerPolicy="no-referrer" />
      {gif.provider === "klipy" ? <figcaption className="muted small">Powered by KLIPY</figcaption> : null}
      {gif.provider === "giphy" ? <figcaption className="muted small">Powered by GIPHY</figcaption> : null}
    </figure>
  );
}

export function KudosItem({ kudos, ctx, id }: { kudos: Kudos; ctx: KudosContext; id?: string }) {
  const giver = ctx.peopleById.get(kudos.giverId) ?? unknownPerson;
  const recipients = kudos.recipientIds.map((personId) => ctx.peopleById.get(personId) ?? unknownPerson);
  // No type label: the message speaks for itself. A kudos card (and its GIF) shows above it, as in Slack.
  const found = kudos.typeId ? ctx.cards?.get(kudos.typeId) : undefined;
  const card = found ? cardModel(kudos, found.type, found.imageUrl, ctx.peopleBySlackId) : null;
  const message = mrkdwnToPlainText(kudos.message, ctx.peopleBySlackId);
  return (
    <li className="kudos-item" id={id}>
      <Avatar person={giver} />
      <div className="kudos-body">
        <p className="kudos-line">
          <strong>{giver.displayName}</strong> <span className="muted">gave kudos to</span> <strong>{names(recipients)}</strong>
        </p>
        {card ? (
          <KudosCard title={card.title} color={card.color} headline={card.headline} imageUrl={card.imageUrl} />
        ) : null}
        <KudosGif gif={kudos.gif} />
        {/* The card's headline is the first line: the text below only when there's more to read. */}
        {card && message.trim() === card.headline ? null : <p className="kudos-message">{message}</p>}
        <p className="kudos-meta">
          <time dateTime={kudos.createdAt.toISOString()} className="muted small">
            {timeAgo(kudos.createdAt, ctx.now, ctx.timeZone)}
          </time>
          {kudos.source === "qr" ? <span className="muted small"> · from a QR code</span> : null}
        </p>
      </div>
    </li>
  );
}

/**
 * An approved note from a visitor (a QR code): their name and organization, who it's for and what
 * they wrote, marked as from a visitor. Plain text (React escapes it); never their email.
 */
export function VisitorItem({ note, ctx, id }: { note: VisitorRecognition; ctx: KudosContext; id?: string }) {
  const recipients = note.recipientIds.map((personId) => ctx.peopleById.get(personId) ?? unknownPerson);
  return (
    <li className="kudos-item visitor-item" id={id}>
      <span className="award-badge" aria-hidden="true">
        👋
      </span>
      <div className="kudos-body">
        <p className="kudos-line">
          <strong>{note.submitterName}</strong>
          {note.submitterOrg ? <span className="muted"> from {note.submitterOrg}</span> : null} <span className="muted">recognized</span>{" "}
          <strong>{names(recipients)}</strong> <span className="pill">Visitor</span>
        </p>
        <p className="kudos-message">{note.message}</p>
        <p className="kudos-meta">
          <time dateTime={note.sharedAt.toISOString()} className="muted small">
            {timeAgo(note.sharedAt, ctx.now, ctx.timeZone)}
          </time>
        </p>
      </div>
    </li>
  );
}

/** `idPrefix` numbers the items (`feed-1`, `feed-2`, …) so "Show more" can jump to the first new one. */
export function KudosList({
  kudos,
  ctx,
  empty,
  idPrefix,
}: {
  kudos: Kudos[];
  ctx: KudosContext;
  empty: string;
  idPrefix?: string;
}) {
  if (kudos.length === 0) return <p className="muted empty">{empty}</p>;
  return (
    <ul className="kudos-list">
      {kudos.map((k, i) => (
        <KudosItem key={k.id} kudos={k} ctx={ctx} id={idPrefix ? `${idPrefix}-${i + 1}` : undefined} />
      ))}
    </ul>
  );
}

/** A spot award in a list: who gave whom which award, why, and when (no points: like kudos, those stay private). */
export function AwardItem({ grant, award, ctx, id }: { grant: AwardGrant; award: Pick<Award, "name" | "emoji"> | undefined; ctx: KudosContext; id?: string }) {
  const giver = ctx.peopleById.get(grant.giverId) ?? unknownPerson;
  const recipient = ctx.peopleById.get(grant.recipientId) ?? unknownPerson;
  return (
    <li className="kudos-item award-item" id={id}>
      <span className="award-badge" aria-hidden="true">
        {award ? webEmoji(award) : "🏆"}
      </span>
      <div className="kudos-body">
        <p className="kudos-line">
          <strong>{recipient.displayName}</strong> <span className="muted">received the</span> <strong>{award?.name ?? "spot"}</strong>{" "}
          <span className="muted">award from</span> <strong>{giver.displayName}</strong>
        </p>
        <p className="kudos-message">{grant.message}</p>
        <p className="kudos-meta">
          <time dateTime={grant.createdAt.toISOString()} className="muted small">
            {timeAgo(grant.createdAt, ctx.now, ctx.timeZone)}
          </time>
        </p>
      </div>
    </li>
  );
}

/** Kudos, spot awards and visitors' notes together, newest first (the Home feed). */
export function FeedList({
  entries,
  awards,
  ctx,
  empty,
  idPrefix,
}: {
  entries: FeedEntry<Kudos, AwardGrant, VisitorRecognition>[];
  awards: ReadonlyMap<string, Pick<Award, "name" | "emoji">>;
  ctx: KudosContext;
  empty: string;
  idPrefix?: string;
}) {
  if (entries.length === 0) return <p className="muted empty">{empty}</p>;
  return (
    <ul className="kudos-list">
      {entries.map((e, i) =>
        e.kind === "kudos" ? (
          <KudosItem key={`k-${e.item.id}`} kudos={e.item} ctx={ctx} id={idPrefix ? `${idPrefix}-${i + 1}` : undefined} />
        ) : e.kind === "visitor" ? (
          <VisitorItem key={`v-${e.item.id}`} note={e.item} ctx={ctx} id={idPrefix ? `${idPrefix}-${i + 1}` : undefined} />
        ) : (
          <AwardItem key={`a-${e.item.id}`} grant={e.item} award={awards.get(e.item.awardId)} ctx={ctx} id={idPrefix ? `${idPrefix}-${i + 1}` : undefined} />
        ),
      )}
    </ul>
  );
}
