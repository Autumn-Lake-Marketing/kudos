import "server-only";
import { randomBytes } from "node:crypto";
import { MemoryStore } from "@/lib/data/memory-store";
import { builtinKudosTypes } from "@/lib/kudos/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { premiumShelfRows } from "@/lib/seed/premium-shelf";
import type { SlackUser } from "@/lib/slack/client";
import { FakeSlackClient } from "@/lib/slack/fake-client";

/**
 * Demo-mode singletons (see src/lib/demo.ts): the fake seed in memory and a fake Slack
 * workspace whose members match the fake people, so every admin button works offline.
 */
const holder = globalThis as unknown as { __kudosDemo?: { store: MemoryStore; slack: FakeSlackClient } };

/**
 * A few round 1 examples so the demo has something in every new page: kudos with cards, a premium
 * gift request waiting to be ordered, one shipped and delivered (with what we paid), and a direct
 * gift waiting for its address. Fake people only. MemoryStore's writes finish synchronously.
 */
function showRound1(store: MemoryStore) {
  const byEmail = (email: string) => store.people.find((p) => p.email === email);
  const maya = byEmail("maya.cohen@example.com");
  const omar = byEmail("omar.haddad@example.com");
  const priya = byEmail("priya.raman@example.com");
  const tamar = byEmail("tamar.bendavid@example.com");
  if (!maya || !omar || !priya || !tamar) return;
  // A fake super admin to try the admin pages as (KUDOS_DEMO_USER_EMAIL=tamar.bendavid@example.com).
  store.giving.set(tamar.id, { personId: tamar.id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: "super_admin" });
  const types = store.kudosTypes;
  store.kudos
    .slice()
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 6)
    .forEach((k, i) => {
      if (i % 2 === 0) {
        k.typeId = types[(i / 2) % types.length]!.id;
        k.cardToken = randomBytes(16).toString("hex");
      }
    });
  const now = new Date();
  for (const person of [maya, omar]) {
    store.ledger.push({ id: `demo-r1-${person.id}`, kind: "adjust", personId: person.id, amount: 3000, giverId: null, kudosId: null, redemptionId: null, reason: "Demo: points for the gift shelf", createdBy: "demo", createdAt: now });
  }
  const address = (name: string, n: number) => ({ name, line1: `${n} Example Street`, line2: null, city: "Sampletown", region: null, postalCode: `0000${n}`, country: "Example Country", phone: `+1 555 010${n}` });
  const ignore = () => {};
  void store
    .requestRedemption({ personId: maya.id, prizeId: "premium-jbl-charge-6", denominationId: null, variantId: null, shipping: address("Maya Cohen", 1), requestKey: "demo-round1-request-0001" })
    .then((r) => store.actOnRedemption({ redemptionId: r.id, action: "approve", actor: "demo-admin@example.com" }))
    .catch(ignore);
  void store
    .requestRedemption({ personId: omar.id, prizeId: "premium-yeti-rambler-20-oz-tumbler", denominationId: null, variantId: null, shipping: address("Omar Haddad", 4), requestKey: "demo-round1-request-0002" })
    .then(async (r) => {
      await store.actOnRedemption({ redemptionId: r.id, action: "approve", actor: "demo-admin@example.com" });
      await store.recordGiftOrder({ redemptionId: r.id, orderNumber: "DEMO-ORDER-0001", actualPaidCents: 3_500, actor: "demo-admin@example.com" });
      await store.shipGift({ redemptionId: r.id, trackingUrl: "https://tracking.example.com/DEMO1", trackingNumber: "DEMO1", trackingCarrier: "Example Post", actor: "demo-admin@example.com" });
    })
    .catch(ignore);
  void store
    .createDirectGift({ personId: priya.id, prizeId: "premium-ember-mug-2-10-oz", shipping: null, note: "Thanks for the data clean-up!", actor: "demo-admin@example.com", actorPersonId: null, requestKey: "demo-round1-direct-0001" })
    .catch(ignore);
}

export function demoDeps(): { store: MemoryStore; slack: FakeSlackClient } {
  if (!holder.__kudosDemo) {
    const data = buildFakeData();
    const users: SlackUser[] = data.people.map((p, i) => ({
      id: `U0DEMO${String(i + 1).padStart(2, "0")}`,
      profile: { email: p.email ?? undefined, display_name: p.displayName, real_name: p.realName ?? undefined, title: p.title ?? undefined },
    }));
    const store = MemoryStore.fromFakeData(data, new Date(), { kudosChannelId: "C0KUDOS" });
    // Round 1: the built-in kudos cards and the starter gift shelf (a few published to show the shop).
    store.kudosTypes = builtinKudosTypes();
    const shelf = premiumShelfRows({ published: ["jbl-charge-6", "yeti-rambler-20-oz-tumbler", "stanley-quencher-h2-0-flowstate-40-oz", "ember-mug-2-10-oz"] });
    store.prizes.push(...shelf.prizes);
    for (const s of shelf.sourcing) store.sourcing.set(s.prizeId, s);
    store.priceChecks.push(...shelf.checks);
    showRound1(store);
    holder.__kudosDemo = {
      store,
      slack: new FakeSlackClient(users, [
        { id: "C0CELEBRATE", name: "celebrations" },
        { id: "C0GENERAL", name: "general" },
        { id: "C0KUDOS", name: "kudos" },
      ]),
    };
  }
  return holder.__kudosDemo;
}
