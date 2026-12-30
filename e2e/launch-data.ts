/**
 * What the launch specs add to the seed inside a test (the reset before the next one takes it out): a
 * catalogue the size of staging's (about 200 rewards and 300 photos), a food and drink card that must
 * never show, a gift card and a premium gift the member can ask for, and a challenge and a survey for
 * the pages that need one. Fake names, our own placeholder pictures.
 */
import { PERSON_IDS } from "./constants";
import { query, withDb } from "./db";

const id = (n: number) => `e2e0f000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const LAUNCH = {
  panera: { id: id(901), name: "Panera Bread gift card" },
  diner: { id: id(902), name: "E2E Diner gift card" },
  grocer: { id: id(903), name: "E2E Grocer gift card", tenId: id(953), points: 100 },
  visa: { id: id(904), name: "E2E Prepaid Visa gift card" },
  tumbler: { id: id(905), name: "E2E Steel tumbler", points: 150 },
  headphones: { id: id(906), name: "E2E Headphones", points: 450 },
  challenge: { id: id(701), title: "E2E Share a win" },
  survey: { id: id(801), roundId: id(811), title: "E2E How was the week" },
} as const;
/** Rewards the member's store shows on top of the fake seed's own. */
export const LOAD_REWARDS = 194;

export async function seedStagingSize(): Promise<void> {
  await withDb((client) =>
    client.query(`
begin;
-- 164 gift cards and 30 premium gifts, one to three photos each.
insert into public.prizes (id, type, category, name, description, brand, point_cost, is_published, sort_order, gift_card_group)
  select ('e2e0f000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid,
    case when g <= 164 then 'gift_card' else 'premium_gift' end, case when g <= 164 then 'gift_cards' else 'premium_gifts' end,
    'E2E ' || case when g <= 164 then 'Store ' else 'Gift ' end || lpad(g::text, 3, '0'), 'Test reward for the browser tests.', 'E2E Brand ' || g,
    case when g <= 164 then null else 2000 + g end, true, 1000 + g,
    case when g <= 164 then (array['general_retail', 'grocery_and_supermarkets', 'electronics', 'home'])[1 + g % 4] end
  from generate_series(1, ${LOAD_REWARDS}) g;
insert into public.prize_denominations (prize_id, value_cents, point_cost)
  select ('e2e0f000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, v * 100, v * 10 from generate_series(1, 164) g, unnest(case when g % 2 = 0 then array[25] else array[25, 50] end) v;
insert into public.prize_images (prize_id, url, alt, sort_order)
  select ('e2e0f000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, case when g <= 164 then '/prize-placeholders/coffee-card.svg' else '/prize-placeholders/premium-gift.svg' end, 'E2E picture', k
  from generate_series(1, ${LOAD_REWARDS}) g, generate_series(1, case when g > 120 then 2 else 1 end) k;

insert into public.prizes (id, type, category, name, description, brand, point_cost, is_published, is_archived, sort_order, gift_card_group, amount_mode, amount_min_cents, amount_max_cents, tremendous_product_id) values
  ('${LAUNCH.panera.id}', 'gift_card', 'gift_cards', '${LAUNCH.panera.name}', '', 'Panera Bread', null, true, true, 900, 'food_and_drink', 'fixed', null, null, null),
  ('${LAUNCH.diner.id}', 'gift_card', 'gift_cards', '${LAUNCH.diner.name}', '', 'E2E Diner', null, true, true, 901, 'food_and_drink', 'fixed', null, null, null),
  ('${LAUNCH.grocer.id}', 'gift_card', 'gift_cards', '${LAUNCH.grocer.name}', 'Groceries at any E2E store.', 'E2E Grocer', null, true, false, 902, 'grocery_and_supermarkets', 'fixed', null, null, null),
  ('${LAUNCH.visa.id}', 'gift_card', 'gift_cards', '${LAUNCH.visa.name}', 'Works anywhere.', 'E2E Visa', null, true, false, 903, 'visa_card', 'any', 500, 50000, 'E2EVISA0001'),
  ('${LAUNCH.tumbler.id}', 'premium_gift', 'premium_gifts', '${LAUNCH.tumbler.name}', 'Keeps coffee hot.', 'E2E Outfitters', ${LAUNCH.tumbler.points}, true, false, 904, null, 'fixed', null, null, null),
  ('${LAUNCH.headphones.id}', 'premium_gift', 'premium_gifts', '${LAUNCH.headphones.name}', 'Quiet everywhere.', 'E2E Audio', ${LAUNCH.headphones.points}, true, false, 905, null, 'fixed', null, null, null);
insert into public.prize_denominations (id, prize_id, value_cents, point_cost) values
  ('${LAUNCH.grocer.tenId}', '${LAUNCH.grocer.id}', 1000, ${LAUNCH.grocer.points}),
  ('${id(951)}', '${LAUNCH.panera.id}', 1000, 100), ('${id(952)}', '${LAUNCH.diner.id}', 1000, 100);
insert into public.prize_images (prize_id, url, alt, sort_order) values
  ('${LAUNCH.grocer.id}', '/prize-placeholders/coffee-card.svg', '', 0), ('${LAUNCH.visa.id}', '/prize-placeholders/coffee-card.svg', '', 0),
  ('${LAUNCH.tumbler.id}', '/prize-placeholders/premium-gift.svg', '', 0), ('${LAUNCH.tumbler.id}', '/prize-placeholders/lunch.svg', '', 1),
  ('${LAUNCH.headphones.id}', '/prize-placeholders/premium-gift.svg', '', 0);
-- The migrations' own gifts go after these, so the first row is the same whatever the catalog grows to.
update public.prizes z set sort_order = z.sort_order + 5000 from public.prize_sourcing s where s.prize_id = z.id and s.seed_key is not null;
commit;`),
  );
}

/** A challenge open to everyone and a survey the member was asked to answer. */
export async function seedMemberExtras(): Promise<void> {
  await query("insert into public.kudos_challenges (id, title, description, evidence, status, live_at, announce, created_by) values ($1, $2, 'Tell us about something that went well.', 'optional', 'live', now() - interval '1 day', false, 'e2e-super-admin@example.com')", [
    LAUNCH.challenge.id,
    LAUNCH.challenge.title,
  ]);
  await query("insert into public.kudos_surveys (id, kind, title, anonymity, status, launched_at, created_by) values ($1, 'custom', $2, 'attributed', 'live', now() - interval '1 day', 'e2e-super-admin@example.com')", [LAUNCH.survey.id, LAUNCH.survey.title]);
  await query("insert into public.kudos_survey_questions (survey_id, position, type, prompt) values ($1, 0, 'scale', 'How was it?'), ($1, 1, 'text', 'Anything to add?')", [LAUNCH.survey.id]);
  await query("insert into public.kudos_survey_rounds (id, survey_id, round_key, opens_at, closes_at) values ($1, $2, 'once', now() - interval '1 day', now() + interval '5 days')", [LAUNCH.survey.roundId, LAUNCH.survey.id]);
  await query("insert into public.kudos_survey_invites (round_id, person_id) values ($1, $2)", [LAUNCH.survey.roundId, PERSON_IDS.member]);
}

/**
 * Publishes the whole starter shelf, as on staging: the migrations publish the 64 later gifts themselves,
 * and leave the first 30 as drafts (an admin adds their photos). Returns how many the shop then shows:
 * two of the 30 are hidden for stock.
 */
export async function publishStarterShelf(): Promise<number> {
  const rows = await query<{ hidden: boolean }>("update public.prizes z set is_published = true from public.prize_sourcing s where s.prize_id = z.id and s.seed_key is not null returning z.stock_hidden as hidden");
  return rows.filter((r) => !r.hidden).length;
}
