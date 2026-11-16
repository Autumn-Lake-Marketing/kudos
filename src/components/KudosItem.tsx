import type { MessageTemplate, Kudos, Person } from "@/lib/domain/types";
import { timeAgo } from "@/lib/format";
import { mrkdwnToPlainText } from "@/lib/slack/mrkdwn";
import { Avatar } from "./Avatar";

export interface KudosContext {
  peopleById: Map<string, Person>;
  peopleBySlackId: Map<string, Person>;
  valuesById: Map<string, MessageTemplate>;
  now: Date;
  timeZone: string;
}

export function buildKudosContext(people: Person[], values: MessageTemplate[], timeZone: string, now = new Date()): KudosContext {
  return {
    peopleById: new Map(people.map((p) => [p.id, p])),
    peopleBySlackId: new Map(people.filter((p) => p.slackUserId).map((p) => [p.slackUserId!, p])),
    valuesById: new Map(values.map((v) => [v.id, v])),
    now,
    timeZone,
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
  const value = kudos.templateId ? ctx.valuesById.get(kudos.templateId) : undefined;
  return (
    <li className="kudos-item" id={id}>
      <Avatar person={giver} />
      <div className="kudos-body">
        <p className="kudos-line">
          <strong>{giver.displayName}</strong> <span className="muted">gave kudos to</span> <strong>{names(recipients)}</strong>
        </p>
        <p className="kudos-message">{mrkdwnToPlainText(kudos.message, ctx.peopleBySlackId)}</p>
        <p className="kudos-meta">
          {value ? (
            <span className="pill">
              <span aria-hidden="true">{value.emoji}</span> {value.name}
            </span>
          ) : null}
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
