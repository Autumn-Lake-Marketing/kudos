-- Saves a kudos and its recipients in one transaction. Called by the Slack integration with
-- the service role only.
create or replace function public.create_kudos(
  p_giver_id uuid,
  p_recipient_ids uuid[],
  p_value_id uuid,
  p_message text,
  p_source text,
  p_context_permalink text
)
returns public.kudos
language plpgsql
security invoker
set search_path = ''
as $$
declare
  created public.kudos;
begin
  if coalesce(array_length(p_recipient_ids, 1), 0) = 0 then
    raise exception 'A kudos needs at least one recipient';
  end if;
  if p_giver_id = any (p_recipient_ids) then
    raise exception 'You cannot give kudos to yourself';
  end if;

  insert into public.kudos (giver_id, value_id, message, source, context_permalink)
  values (p_giver_id, p_value_id, p_message, p_source, p_context_permalink)
  returning * into created;

  insert into public.kudos_recipients (kudos_id, person_id)
  select created.id, r.person_id
  from (select distinct unnest(p_recipient_ids) as person_id) r;

  return created;
end;
$$;

revoke execute on function public.create_kudos(uuid, uuid[], uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.create_kudos(uuid, uuid[], uuid, text, text, text) to service_role;
