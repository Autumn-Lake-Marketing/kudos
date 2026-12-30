-- Company values become message templates.
--
-- A template is a short label (the existing `name`, shown as a button in Slack's "Give kudos"
-- form) plus `template_text`: what clicking the button puts in the message box, which the giver
-- can then edit. The table keeps its name (`public."values"`) and kudos keep `value_id` (now:
-- the template the giver last clicked, optional, for analytics only), so nothing is renamed and
-- existing rows, policies and functions are untouched. RLS is unchanged: members read, admins
-- write.
--
-- Additive and safe to run twice. The app checks a label is 1–40 characters; the database keeps
-- its existing 1–80 check on `name` so no existing row breaks.

alter table public."values" add column if not exists template_text text not null default '';

alter table public."values" drop constraint if exists values_template_text_length;
alter table public."values"
  add constraint values_template_text_length check (char_length(template_text) <= 1000);

-- The five starting values get their own starter text, only where nobody has written one yet.
update public."values" as v
set template_text = t.template_text
from (
  values
    ('00000000-0000-4000-8000-000000000001'::uuid, 'Thanks for being such a great teammate! When you helped with ___, it made a real difference.'),
    ('00000000-0000-4000-8000-000000000002'::uuid, 'Thank you for the care you showed when ___. It meant a lot to the people around you.'),
    ('00000000-0000-4000-8000-000000000003'::uuid, 'You went above and beyond on ___. Thank you for the extra effort!'),
    ('00000000-0000-4000-8000-000000000004'::uuid, 'Thank you for doing the right thing with ___, even when it wasn''t the easy choice.'),
    ('00000000-0000-4000-8000-000000000005'::uuid, 'It''s been great watching you grow. The way you ___ shows how much you''ve learned.')
) as t (id, template_text)
where v.id = t.id
  and v.template_text = '';

-- Any other value an admin added: start from its description, or its name when it has none.
update public."values"
set template_text = left(case when btrim(description) <> '' then btrim(description) else btrim(name) end, 1000)
where template_text = '';
