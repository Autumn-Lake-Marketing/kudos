-- The five starting company values. Admins can edit, reorder, hide or add values afterwards.
-- Kept in a migration (not only the seed) so production starts with them too.
insert into public."values" (id, name, emoji, description, sort_order) values
  ('00000000-0000-4000-8000-000000000001', 'Teamwork', '🤝', 'We win together: sharing context, lending a hand and making each other better.', 1),
  ('00000000-0000-4000-8000-000000000002', 'Compassion', '💛', 'We lead with care for our clients and for each other.', 2),
  ('00000000-0000-4000-8000-000000000003', 'Going the Extra Mile', '🚀', 'We do more than asked when it matters, and we do it with heart.', 3),
  ('00000000-0000-4000-8000-000000000004', 'Integrity', '🧭', 'We are honest, keep our word and do the right thing when no one is watching.', 4),
  ('00000000-0000-4000-8000-000000000005', 'Growth', '🌱', 'We stay curious, learn out loud and help others level up.', 5)
on conflict (id) do nothing;
