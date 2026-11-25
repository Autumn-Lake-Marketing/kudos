import type { Kudos, KudosType, Person } from "@/lib/domain/types";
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

export function KudosItem({ kudos, ctx, id }: { kudos: Kudos; ctx: KudosContext; id?: string }) {
  const giver = ctx.peopleById.get(kudos.giverId) ?? unknownPerson;
  const recipients = kudos.recipientIds.map((personId) => ctx.peopleById.get(personId) ?? unknownPerson);
  // No template label: the message speaks for itself. A kudos card shows above it (same as Slack).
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
        {/* The card's headline is the first line: the text below only when there's more to read. */}
        {card && message.trim() === card.headline ? null : <p className="kudos-message">{message}</p>}
        <p className="kudos-meta">
          <time dateTime={kudos.createdAt.toISOString()} className="muted small">
            {timeAgo(kudos.createdAt, ctx.now, ctx.timeZone)}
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
