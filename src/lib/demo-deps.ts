import "server-only";
import { siteUrl } from "@/lib/config";
import { randomBytes } from "node:crypto";
import type { ConfirmedDelivery } from "@/lib/domain/types";
import { MemoryStore } from "@/lib/data/memory-store";
import { builtinKudosTypes } from "@/lib/kudos/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { premiumShelfRows } from "@/lib/seed/premium-shelf";
import type { SlackUser } from "@/lib/slack/client";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { appTimezone } from "@/lib/config";
import { isCountedTeammate } from "@/lib/surveys/rules";
import { pulsePeriod } from "@/lib/surveys/schedule";
import { defaultQuestions } from "@/lib/surveys/starter";
import { addDays, zonedDate } from "@/lib/time/zoned";

/** The shelf's gifts in the demo shop: a few of each product type, and brands with more than one. */
const DEMO_SHELF = [
  "jbl-charge-6", "yeti-rambler-20-oz-tumbler", "stanley-quencher-h2-0-flowstate-40-oz", "ember-mug-2-10-oz",
  "jbl-flip-7", "sonos-roam-2", "yeti-daytrip-5l-lunch-box", "stanley-classic-legendary-bottle-1-5-qt", "hydro-flask-32-oz-wide-mouth",
  "logitech-mx-master-4", "logitech-mx-keys-s", "logitech-litra-glow", "moleskine-classic-notebook-large", "ninja-crispi-glass-air-fryer",
  "breville-fresh-and-furious-blender", "breville-bambino-espresso-machine", "breville-smart-grinder-pro", "bellroy-tech-kit", "bellroy-via-backpack",
  "hatch-restore-3", "theragun-relief", "garmin-forerunner-165", "carhartt-knit-cuffed-beanie-a18",
];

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
  // A fake rewards manager: Requests, Approvals, the Order queue and Overview only
  // (KUDOS_DEMO_USER_EMAIL=yosef.katz@example.com).
  const yosef = byEmail("yosef.katz@example.com");
  if (yosef) store.giving.set(yosef.id, { personId: yosef.id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: "rewards_manager" });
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
  const address = (name: string, n: number): ConfirmedDelivery => ({
    name,
    line1: `${n} Example Street`,
    line2: null,
    noUnit: true,
    city: "New York",
    region: "NY",
    postalCode: `1000${n}`,
    country: "United States",
    phone: `+1212555010${n}`,
    addressType: "residential",
    businessHours: null,
    leaveAt: "By the front door",
    gateCode: null,
    validation: "format_only",
  });
  const ignore = () => {};
  void store
    .requestRedemption({ personId: maya.id, prizeId: "premium-jbl-charge-6", denominationId: null, variantId: null, shipping: address("Maya Cohen", 1), requestKey: "demo-round1-request-0001" })
    .then((r) => store.actOnRedemption({ redemptionId: r.id, action: "approve", actor: "demo-admin@example.com" }))
    .catch(ignore);
  void store
    .requestRedemption({ personId: omar.id, prizeId: "premium-yeti-rambler-20-oz-tumbler", denominationId: null, variantId: null, shipping: address("Omar Haddad", 4), requestKey: "demo-round1-request-0002" })
    .then(async (r) => {
      await store.actOnRedemption({ redemptionId: r.id, action: "approve", actor: "demo-admin@example.com" });
      const order = { kind: "request" as const, id: r.id, actor: "demo-admin@example.com" };
      await store.claimOrder({ ...order, actorPersonId: null });
      await store.recordPurchase({ ...order, retailer: "Example Store", orderNumber: "DEMO-ORDER-0001", actualPaidCents: 3_500, overPriceOk: true, token: randomBytes(32).toString("base64url") });
      await store.shipOrder({ ...order, carrier: "Other", trackingNumber: "DEMO1", trackingUrl: "https://tracking.example.com/shipment" });
    })
    .catch(ignore);
  void store
    .createDirectGift({ personId: priya.id, prizeId: "premium-ember-mug-2-10-oz", shipping: null, note: "Thanks for the data clean-up!", actor: "demo-admin@example.com", actorPersonId: null, requestKey: "demo-round1-direct-0001" })
    .catch(ignore);
}

/** A plain gift card drawing for the demo's fake cards (our own art: a colored card and its name). */
function demoCardArt(brand: string, color: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" rx="18" fill="${color}"/><rect y="138" width="320" height="14" fill="#ffffff" fill-opacity="0.18"/><circle cx="276" cy="44" r="14" fill="#ffffff" fill-opacity="0.85"/><text x="28" y="98" font-family="system-ui, sans-serif" font-size="30" font-weight="700" fill="#ffffff">${brand}</text><text x="28" y="124" font-family="system-ui, sans-serif" font-size="15" fill="#ffffff" fill-opacity="0.8">GIFT CARD</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/**
 * The Rewards store's home rows: two featured rewards, and the coffee card plus a few fake gift
 * cards added this month (so they're new), each with a subcategory. Fake brands, our own drawings.
 */
function showRewardsStore(store: MemoryStore) {
  const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  for (const name of ["Team lunch on us", "Ember Mug 2, 10 oz"]) {
    const prize = store.prizes.find((p) => p.name === name);
    if (prize) prize.isFeatured = true;
  }
  const coffee = store.prizes.find((p) => p.name === "Coffee gift card");
  if (coffee) {
    coffee.createdAt = daysAgo(6);
    coffee.giftCardGroup = "grocery_and_supermarkets";
  }
  const cards: [brand: string, color: string, group: string][] = [
    ["Example Books", "#2f5d8a", "entertainment"],
    ["Example Cinema", "#8a2f4f", "entertainment"],
    ["Example Grocer", "#2f7a4f", "grocery_and_supermarkets"],
    ["Example Travel", "#5b45c9", "travel"],
    ["Example Outdoors", "#7a5a2f", "fashion"],
  ];
  cards.forEach(([brand, color, group], i) => {
    const id = `demo-gift-card-${i + 1}`;
    store.prizes.push({
      id,
      type: "gift_card",
      category: "gift_cards",
      name: `${brand} gift card`,
      description: "A digital gift card, sent to you by email code. Demo data.",
      brand,
      pointCost: null,
      stock: null,
      isPublished: true,
      isArchived: false,
      isExample: false,
      sortOrder: 100 + i,
      denominations: [25, 50, 100].map((dollars, j) => ({ id: `${id}-${dollars}`, prizeId: id, valueCents: dollars * 100, pointCost: dollars * 10, isActive: true, sortOrder: j, tremendousProductId: null })),
      variants: [],
      images: [{ id: `${id}-image`, prizeId: id, storagePath: null, url: demoCardArt(brand, color), alt: `${brand} gift card`, sortOrder: 0 }],
      createdAt: daysAgo(i + 1),
      giftCardGroup: group,
    });
  });
}

/**
 * Demo surveys (fake people only): an anonymous monthly pulse with two closed rounds that have
 * enough answers to show results, and an open custom survey everyone was asked to answer, so the
 * survey pages have something in them. Answers are made up from the person's place in the list.
 */
async function showSurveys(store: MemoryStore) {
  const people = store.people.filter(isCountedTeammate);
  if (people.length < 4) return;
  const day = 86_400_000;
  const now = Date.now();
  const pulse = await store.saveSurvey(null, {
    kind: "pulse",
    title: "Monthly team pulse",
    intro: "Five minutes on how things are going.",
    anonymity: "anonymous",
    audience: "everyone",
    cadence: "monthly",
    cadenceDay: 1,
    onboardingDay: null,
    opensAt: null,
    closeAfterDays: 7,
    announce: false,
    rewardPoints: 20,
    questions: defaultQuestions("pulse", null),
    actor: "demo-admin@example.com",
  });
  await store.setSurveyStatus(pulse, "live");
  const survey = (await store.getSurvey(pulse))!;
  survey.launchedAt = new Date(now - 70 * day);
  Object.assign(store.surveys.find((s) => s.id === pulse)!, { launchedAt: survey.launchedAt });
  // The two months before this one, from their 2nd (so each round has its own month).
  const today = new Date(now);
  for (const [r, back] of [[0, 2], [1, 1]] as const) {
    const opensAt = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, 2, 6));
    const { round } = await store.openSurveyRound({ surveyId: pulse, roundKey: pulsePeriod(opensAt, appTimezone(), "monthly", 1).key, personId: null, opensAt, closesAt: new Date(now + day) });
    for (const [i, p] of people.entries()) {
      await store.inviteToSurveyRound(round.id, p.id);
      if ((i + r) % 4 === 3) continue;
      const answers: Record<string, number | string | string[]> = {};
      for (const q of survey.questions) {
        if (q.type === "enps") answers[q.id] = [10, 9, 8, 6, 9, 7, 10, 5][(i + r) % 8]!;
        else if (q.type === "scale") answers[q.id] = 2 + ((i + q.position + r) % 4);
        else if (q.type === "text" && i % 3 === 0) answers[q.id] = ["More time for deep work, please.", "The new onboarding docs helped a lot.", "Fewer meetings on Fridays would be great.", "Thanks for the team lunch!"][(i / 3 + r) % 4]!;
      }
      await store.submitSurveyResponse({ roundId: round.id, personId: p.id, answers, requestKey: `demo-pulse-${r}-${i}` });
    }
    Object.assign(store.surveyRounds.find((x) => x.id === round.id)!, { closesAt: new Date(opensAt.getTime() + 7 * day), closedAt: new Date(opensAt.getTime() + 7 * day), remindedAt: new Date(opensAt.getTime() + 6 * day) });
  }
  const custom = await store.saveSurvey(null, {
    kind: "custom",
    title: "Office move check-in",
    intro: "We're planning the new office. Tell us what matters to you.",
    anonymity: "anonymous",
    audience: "everyone",
    cadence: null,
    cadenceDay: null,
    onboardingDay: null,
    opensAt: null,
    closeAfterDays: 7,
    announce: false,
    rewardPoints: 15,
    questions: [
      { type: "single", prompt: "How many days a week would you like to be in the office?", options: ["One", "Two or three", "Four or five"], required: true, category: null },
      { type: "multi", prompt: "What would make the office better for you?", options: ["Quiet rooms", "Better coffee", "More meeting rooms", "Standing desks"], required: false, category: null },
      { type: "scale", prompt: "I can focus well in our current office.", options: [], required: true, category: null },
      { type: "text", prompt: "Anything else we should know?", options: [], required: false, category: null },
    ],
    actor: "demo-admin@example.com",
  });
  await store.setSurveyStatus(custom, "live");
  const { round } = await store.openSurveyRound({ surveyId: custom, roundKey: "once", personId: null, opensAt: new Date(now - day), closesAt: new Date(now + 6 * day) });
  for (const p of people) await store.inviteToSurveyRound(round.id, p.id);
}

/**
 * Demo spot awards and challenges (fake people only): two awards (one with a quarterly limit and a
 * delegated giver), a few awards given, a group, a live challenge with claims waiting and approved,
 * and a draft, so the new pages have something in them.
 */
async function showAwardsAndChallenges(store: MemoryStore) {
  const byEmail = (email: string) => store.people.find((p) => p.email === email);
  const [tamar, maya, noa, omar, priya, liam] = ["tamar.bendavid@example.com", "maya.cohen@example.com", "noa.shapiro@example.com", "omar.haddad@example.com", "priya.raman@example.com", "liam.obrien@example.com"].map(byEmail);
  if (!tamar || !maya || !noa || !omar || !priya || !liam) return;
  const timeZone = appTimezone();
  const champion = await store.saveAward(null, { name: "Culture Champion", emoji: ":star:", description: "For someone who makes this a great place to work.", points: 100, budgetCount: 4, period: "quarterly", active: true, giverIds: [maya.id], actor: "demo-admin@example.com" });
  const rocket = await store.saveAward(null, { name: "Above and Beyond", emoji: ":rocket:", description: "Went far past the brief.", points: 50, budgetCount: null, period: "monthly", active: true, actor: "demo-admin@example.com" });
  await store.giveAward({ awardId: champion, giverId: maya.id, recipientId: noa.id, message: "Ran the onboarding buddy program all quarter and made every new person feel at home.", requestKey: "demo-award-0001", timeZone });
  await store.giveAward({ awardId: rocket, giverId: tamar.id, recipientId: omar.id, message: "Rebuilt the reporting dashboard over a weekend so the client demo could go ahead.", requestKey: "demo-award-0002", timeZone });
  const walkers = await store.saveGroup(null, { name: "Walking club", memberIds: [maya.id, noa.id, priya.id, liam.id], actor: "demo-admin@example.com" });
  const steps = await store.saveChallenge(null, {
    title: "10,000 steps a day",
    description: "Walk at least 10,000 steps a day for a week. Share a screenshot from your phone or watch.",
    points: 40,
    evidence: "required",
    evidencePrompt: "A screenshot of your weekly step count",
    audience: "groups",
    groupIds: [walkers],
    startsAt: null,
    endsAt: new Date(Date.now() + 21 * 86_400_000),
    maxClaimsPerPerson: 1,
    announce: true,
    postCompletions: true,
    actor: "demo-admin@example.com",
  });
  await store.setChallengeStatus(steps, "live");
  const cert = await store.saveChallenge(null, {
    title: "Finish the analytics course",
    description: "Complete the internal analytics course and link your certificate.",
    points: 25,
    evidence: "optional",
    evidencePrompt: "Your certificate link",
    audience: "everyone",
    startsAt: null,
    endsAt: null,
    maxClaimsPerPerson: 1,
    announce: true,
    postCompletions: false,
    actor: "demo-admin@example.com",
  });
  await store.setChallengeStatus(cert, "live");
  await store.saveChallenge(null, { title: "Volunteer day", description: "Spend a day volunteering with a local charity.", points: 0, evidence: "none", evidencePrompt: "", audience: "everyone", startsAt: null, endsAt: null, maxClaimsPerPerson: 1, announce: true, postCompletions: false, actor: "demo-admin@example.com" });
  await store.submitChallengeClaim({ challengeId: steps, personId: noa.id, note: "Did it every day this week!", evidenceUrl: "https://example.com/steps-week.png", evidencePath: null, evidenceName: null, requestKey: "demo-claim-0001" });
  const done = await store.submitChallengeClaim({ challengeId: cert, personId: priya.id, note: "Finished all six modules.", evidenceUrl: "https://example.com/certificate", evidencePath: null, evidenceName: null, requestKey: "demo-claim-0002" });
  await store.reviewChallengeClaim({ claimId: done.claim.id, adminPersonId: tamar.id, decision: "approve", note: "Nice work!", actor: "tamar.bendavid@example.com" });
  await store.submitChallengeClaim({ challengeId: cert, personId: liam.id, note: "Done.", evidenceUrl: null, evidencePath: null, evidenceName: null, requestKey: "demo-claim-0003" });
}

/** Demo QR codes' tokens (memory only, demo mode only): /q/<token> works in `next dev`. */
export const DEMO_QR_TOKENS = { visitors: "demoVisitorsFrontDesk".padEnd(43, "0"), teammates: "demoTeammatesLobby".padEnd(43, "0") } as const;

/** QR recognition: a brand, a visitors' code and a teammates' code, one shared visitor note and one waiting. */
async function showQrRecognition(store: MemoryStore) {
  const byEmail = (email: string) => store.people.find((p) => p.email === email);
  const [tamar, maya, noa, omar] = ["tamar.bendavid@example.com", "maya.cohen@example.com", "noa.shapiro@example.com", "omar.haddad@example.com"].map(byEmail);
  if (!tamar || !maya || !noa || !omar) return;
  await store.updateSettings({ brandName: "Harbor Lane Hotel", brandPrimary: "#1f4e79", brandAccent: "#f2a541" });
  const desk = await store.saveQrCode(null, { label: "Front desk", mode: "external", moderated: true, scope: "everyone", groupIds: [], personIds: [], headline: "Did someone make your stay better?", prompt: null, active: true, token: DEMO_QR_TOKENS.visitors, actor: "demo-admin@example.com" });
  await store.saveQrCode(null, { label: "Staff lobby", mode: "internal", moderated: false, scope: "everyone", groupIds: [], personIds: [], headline: null, prompt: null, active: true, token: DEMO_QR_TOKENS.teammates, actor: "demo-admin@example.com" });
  const timeZone = appTimezone();
  const shared = await store.submitQr({ codeId: desk, mode: "external", requestKey: "demo-qr-note-000001", clientHash: "demo-client-hash-0001", recipientIds: [maya.id], message: "Maya found us a quiet room at midnight after our flight was delayed. Above and beyond!", name: "Jordan Visitor", org: "Example Travel Co", email: "jordan@example.com", timeZone });
  if (shared.kind === "recognition") await store.moderateQr({ recognitionId: shared.recognition.id, adminPersonId: tamar.id, decision: "approve", note: null, actor: "tamar.bendavid@example.com", timeZone });
  await store.submitQr({ codeId: desk, mode: "external", requestKey: "demo-qr-note-000002", clientHash: "demo-client-hash-0002", recipientIds: [noa.id, omar.id], message: "Noa and Omar fixed our booking in two minutes. Thank you both!", name: "Sam Guest", org: null, email: null, timeZone });
}

/**
 * Celebrations and segments: a birthday today and one in two days (that person turned their
 * birthday post off), a work anniversary in four days, a segment made from the walking club, and
 * celebration points to show the super admin fields. Fake people only; no birth years.
 */
async function showCelebrations(store: MemoryStore) {
  const byEmail = (email: string) => store.people.find((p) => p.email === email);
  const [maya, noa, omar] = ["maya.cohen@example.com", "noa.shapiro@example.com", "omar.haddad@example.com"].map(byEmail);
  if (!maya || !noa || !omar) return;
  const today = zonedDate(new Date(), appTimezone());
  const on = (days: number) => addDays(today, days);
  await store.setCelebration({ personId: maya.id, kind: "birthday", month: today.month, day: today.day, year: null });
  await store.setCelebration({ personId: noa.id, kind: "birthday", month: on(2).month, day: on(2).day, year: null });
  await store.setCelebration({ personId: omar.id, kind: "work_anniversary", month: on(4).month, day: on(4).day, year: on(4).year - 3 });
  await store.setCelebrationPrefsFor(noa.id, { birthdayPost: false });
  await store.updateSettings({ birthdayPoints: 25, anniversaryPoints: 100 });
  const walkers = store.groups.find((g) => g.name === "Walking club");
  if (walkers) await store.saveSegment(null, { name: "Walkers", groupIds: [walkers.id], includeInactive: false, actor: "demo-admin@example.com" });
}

/**
 * Kudos types and GIFs: one curated GIF on Teamwork and one for Kudos's own posts (our own
 * placeholder art, public/kudos-gifs/), and on the newest Teamwork kudos when the site URL is https
 * (the feed only shows https GIFs on the allowlist).
 */
function showKudosTypeGifs(store: MemoryStore) {
  store.curatedGifs.push(
    { id: "demo-gif-confetti", typeId: "kudos-type-teamwork", imagePath: null, imageUrl: "/kudos-gifs/confetti.gif", alt: "Confetti falling", isActive: true, sortOrder: 0 },
    { id: "demo-gif-confetti-posts", typeId: null, imagePath: null, imageUrl: "/kudos-gifs/confetti.gif", alt: "Confetti falling", isActive: true, sortOrder: 0 },
  );
  const site = siteUrl();
  const latest = [...store.kudos].filter((k) => k.typeId === "kudos-type-teamwork").sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  if (site?.startsWith("https://") && latest) latest.gif = { provider: "curated", id: "demo-gif-confetti", url: `${site}/kudos-gifs/confetti.gif`, previewUrl: null, alt: "Confetti falling" };
}

export function demoDeps(): { store: MemoryStore; slack: FakeSlackClient } {
  if (!holder.__kudosDemo) {
    const data = buildFakeData();
    const users: SlackUser[] = data.people.map((p, i) => ({
      id: `U0DEMO${String(i + 1).padStart(2, "0")}`,
      profile: { email: p.email ?? undefined, display_name: p.displayName, real_name: p.realName ?? undefined, title: p.title ?? undefined },
    }));
    const store = MemoryStore.fromFakeData(data, new Date(), { kudosChannelId: "C0KUDOS" });
    // Round 1: the built-in kudos types and the starter gift shelf (a few published to show the shop).
    store.kudosTypes = builtinKudosTypes();
    showKudosTypeGifs(store);
    const shelf = premiumShelfRows({ published: DEMO_SHELF });
    store.prizes.push(...shelf.prizes);
    for (const s of shelf.sourcing) store.sourcing.set(s.prizeId, s);
    store.priceChecks.push(...shelf.checks);
    showRound1(store);
    showRewardsStore(store);
    void showSurveys(store).catch((error: unknown) => console.error("demo surveys seed failed", error instanceof Error ? error.message : typeof error));
    void showAwardsAndChallenges(store)
      .catch((error: unknown) => console.error("demo awards seed failed", error instanceof Error ? error.message : typeof error))
      // After the awards seed (it makes the walking club the demo segment uses).
      .then(() => showCelebrations(store))
      .catch((error: unknown) => console.error("demo celebrations seed failed", error instanceof Error ? error.message : typeof error));
    void showQrRecognition(store).catch((error: unknown) => console.error("demo QR seed failed", error instanceof Error ? error.message : typeof error));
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
