import "server-only";
import { MemoryStore } from "@/lib/data/memory-store";
import { buildFakeData } from "@/lib/seed/fake-data";
import type { SlackUser } from "@/lib/slack/client";
import { FakeSlackClient } from "@/lib/slack/fake-client";

/**
 * Demo-mode singletons (see src/lib/demo.ts): the fake seed in memory and a fake Slack
 * workspace whose members match the fake people, so every admin button works offline.
 */
const holder = globalThis as unknown as { __kudosDemo?: { store: MemoryStore; slack: FakeSlackClient } };

export function demoDeps(): { store: MemoryStore; slack: FakeSlackClient } {
  if (!holder.__kudosDemo) {
    const data = buildFakeData();
    const users: SlackUser[] = data.people.map((p, i) => ({
      id: `U0DEMO${String(i + 1).padStart(2, "0")}`,
      profile: { email: p.email ?? undefined, display_name: p.displayName, real_name: p.realName ?? undefined, title: p.title ?? undefined },
    }));
    holder.__kudosDemo = {
      store: MemoryStore.fromFakeData(data, new Date(), { kudosChannelId: "C0KUDOS" }),
      slack: new FakeSlackClient(users, [
        { id: "C0CELEBRATE", name: "celebrations" },
        { id: "C0GENERAL", name: "general" },
        { id: "C0KUDOS", name: "kudos" },
      ]),
    };
  }
  return holder.__kudosDemo;
}
