import { MemoryStore } from "@/lib/data/memory-store";
import type { Settings } from "@/lib/domain/types";
import type { SlackUser } from "@/lib/slack/client";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import type { SlackHandlerDeps } from "@/lib/slack/handlers";

/** Fake Slack workspace members. Everyone is fictional. */
export const SLACK_USERS: SlackUser[] = [
  { id: "U0GIVER", profile: { email: "gil.giver@example.com", display_name: "Gil", real_name: "Gil Giver" } },
  { id: "U0ALICE", profile: { email: "alice.adams@example.com", display_name: "Alice", real_name: "Alice Adams" } },
  { id: "U0BOB", profile: { email: "bob.brown@example.com", display_name: "", real_name: "Bob Brown" } },
  { id: "U0CARA", profile: { email: "cara.chen@example.com", display_name: "Cara", real_name: "Cara Chen" } },
  { id: "U0ROBOT", is_bot: true, profile: { display_name: "Deploy Bot" } },
  { id: "U0GONE", deleted: true, profile: { email: "gone.person@example.com", display_name: "Gone" } },
];

export const KUDOS_CHANNEL = "C0KUDOS";

export function setup(settings: Partial<Settings> = { kudosChannelId: KUDOS_CHANNEL }) {
  const store = new MemoryStore();
  store.settings = { ...store.settings, ...settings };
  const slack = new FakeSlackClient(SLACK_USERS.map((u) => ({ ...u })));
  const pending: Promise<void>[] = [];
  const deps: SlackHandlerDeps = { store, slack, defer: (task) => void pending.push(task()) };
  /** Wait for work scheduled with defer() (what Next's after() does after the response). */
  const flush = async () => {
    while (pending.length) await pending.shift();
  };
  return { store, slack, deps, flush };
}

let triggerCounter = 0;

/**
 * A slash command as Slack sends it. Every command gets its own trigger id, as in Slack.
 * `command`: which registered command was typed (`/kudos` unless a test says otherwise).
 */
export function slashParams(text: string, userId = "U0GIVER", triggerId = `trigger-${(triggerCounter += 1)}`, command = "/kudos") {
  return new URLSearchParams({
    command,
    text,
    user_id: userId,
    trigger_id: triggerId,
    response_url: "https://hooks.slack.com/commands/T0FAKE/1/fake",
  });
}

/** `/kudos-balance` and the other single-purpose commands, as Slack sends them (usually with no text). */
export function commandParams(command: string, text = "", userId = "U0GIVER") {
  return slashParams(text, userId, undefined, command);
}
