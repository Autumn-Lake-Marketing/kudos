-- Kudos review fixes: one Slack request makes one kudos. Repo file only: apply it by hand when
-- Avi says so (see the README). Additive and safe to run more than once; keeps every row.
--
-- Before this, a resubmitted modal (after Slack's 3 second timeout) or a replayed slash command
-- saved a second kudos and spent the giver's allowance twice. Now:
--   1. kudos.slack_request_key holds the Slack request that made it (the modal's view id, the
--      slash command's trigger id), unique.
--   2. create_kudos_once() is the Slack entry point: a repeat of the key returns the kudos it
--      already made without writing anything (no second kudos, no second set of points), and
--      it says whether this call made the kudos, so the card and DMs go out once.
--   3. slack_event_receipts remembers Events API event ids, so a retried event isn't processed
--      again.
-- Also (review F8 / F20): the giver lock no longer conflicts with the foreign-key checks of a
-- gift going the other way (no deadlock when two people thank each other at once), and the
-- giver and recipients must be active teammates, not bots, in SQL too.

-- ---------------------------------------------------------------------------
-- Request keys
-- ---------------------------------------------------------------------------

alter table public.kudos
  add column if not exists slack_request_key text
    check (slack_request_key is null or char_length(slack_request_key) between 1 and 200);

comment on column public.kudos.slack_request_key is
  'The Slack request that made this kudos (view id or trigger id); a repeat returns this kudos.';

create unique index if not exists kudos_slack_request_key_idx
  on public.kudos (slack_request_key) where slack_request_key is not null;

-- Events API deliveries already handled (Slack retries an event it thinks we missed).
create table if not exists public.slack_event_receipts (
  event_id text primary key check (char_length(event_id) between 1 and 200),
  received_at timestamptz not null default now()
);
create index if not exists slack_event_receipts_received_at_idx on public.slack_event_receipts (received_at);

-- Written by the Slack integration with the service role only; admins may look.
alter table public.slack_event_receipts enable row level security;
drop policy if exists slack_event_receipts_select_admins on public.slack_event_receipts;
create policy slack_event_receipts_select_admins on public.slack_event_receipts
  for select to authenticated using (public.is_admin());

-- True the first time an event id is seen, false for a repeat. Receipts older than a week are
-- dropped (Slack stops retrying within the hour).
create or replace function public.claim_slack_event(p_event_id text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  claimed text;
begin
  if p_event_id is null or p_event_id = '' then
    raise exception 'An event id is required';
  end if;
  delete from public.slack_event_receipts e where e.received_at < now() - interval '7 days';
  insert into public.slack_event_receipts (event_id) values (p_event_id)
  on conflict (event_id) do nothing
  returning event_id into claimed;
  return claimed is not null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Kudos. Same signatures as before (so older callers and a re-run of an older migration keep
-- working); the bodies add the active / not-bot checks and the lighter giver lock.
-- ---------------------------------------------------------------------------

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
  if not exists (select 1 from public.people p where p.id = p_giver_id and p.is_active and not p.is_bot) then
    raise exception 'Only active teammates can give kudos';
  end if;
  if exists (
    select 1
    from (select distinct unnest(p_recipient_ids) as person_id) r
    left join public.people p on p.id = r.person_id
    where p.id is null or not p.is_active or p.is_bot
  ) then
    raise exception 'Kudos can only go to active teammates (not bots)';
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

-- Same checks as the giving-controls version; only the giver lock changes (see below).
create or replace function public.create_kudos_with_points(
  p_giver_id uuid,
  p_recipient_ids uuid[],
  p_points integer[],
  p_value_id uuid,
  p_message text,
  p_source text,
  p_context_permalink text,
  p_timezone text
)
returns public.kudos
language plpgsql
security invoker
set search_path = ''
as $$
declare
  cfg public.settings;
  own public.people_giving_settings;
  created public.kudos;
  total integer;
  used integer;
  allowance integer;
  period text;
  window_start timestamptz;
begin
  if coalesce(array_length(p_recipient_ids, 1), 0) = 0 then
    raise exception 'A kudos needs at least one recipient';
  end if;
  if coalesce(array_length(p_points, 1), 0) <> array_length(p_recipient_ids, 1) then
    raise exception 'Give a points amount for each recipient';
  end if;
  if p_giver_id = any (p_recipient_ids) then
    raise exception 'You cannot give kudos or points to yourself';
  end if;
  if (select count(distinct r) from unnest(p_recipient_ids) r) <> array_length(p_recipient_ids, 1) then
    raise exception 'Each recipient can only be listed once';
  end if;
  if exists (select 1 from unnest(p_points) a where a is null or a < 0) then
    raise exception 'Points cannot be negative';
  end if;
  total := (select coalesce(sum(a), 0) from unnest(p_points) a);

  select * into cfg from public.settings s where s.id;
  if total > 0 then
    if not cfg.points_enabled then
      raise exception 'Points are turned off, so kudos cannot carry points right now';
    end if;
    if exists (select 1 from unnest(p_points) a where a > 0 and not (a = any (cfg.point_options))) then
      raise exception 'Points must be one of the allowed amounts (%)', array_to_string(cfg.point_options, ', ');
    end if;
    -- One give at a time per giver, so two at once can't both use the same allowance. "No key
    -- update" still makes a second give by the same giver wait, but doesn't block the key-share
    -- lock a ledger row's foreign key takes, so A→B and B→A at once can't deadlock.
    perform 1 from public.people p where p.id = p_giver_id for no key update;
    if not found then
      raise exception 'Unknown giver';
    end if;
    -- No row: every field is null, so the defaults apply.
    select * into own from public.people_giving_settings g where g.person_id = p_giver_id;
    if not coalesce(own.can_give, cfg.giving_enabled_default) then
      raise exception 'Giving points is turned off for you, so kudos cannot carry points. Send it without points';
    end if;
    allowance := coalesce(own.allowance, cfg.monthly_allowance);
    period := coalesce(own.reset_period, cfg.allowance_period);
    window_start := public.points_period_start(now(), p_timezone, period);
    if window_start is null then
      raise exception 'Unknown allowance period %', period;
    end if;
    -- greatest() skips nulls: no resets means the period start.
    window_start := greatest(window_start, own.manual_reset_at, cfg.allowance_reset_at);
    used := public.points_given_since(p_giver_id, window_start);
    if used + total > allowance then
      raise exception 'Not enough points left %: % of % used, % more requested', public.points_period_phrase(period), used, allowance, total;
    end if;
  end if;

  created := public.create_kudos(p_giver_id, p_recipient_ids, p_value_id, p_message, p_source, p_context_permalink);

  insert into public.points_ledger (kind, person_id, amount, giver_id, kudos_id)
  select 'give', t.recipient_id, t.amount, p_giver_id, created.id
  from unnest(p_recipient_ids, p_points) as t (recipient_id, amount)
  where t.amount > 0;

  return created;
end;
$$;

-- The Slack entry point: saves a kudos (with points when p_points is not null) once per key,
-- and says whether this call made it (false = the key was already used; nothing was written).
-- The key is checked first, before any allowance check (a repeat's points were already
-- counted), and stamped on the new kudos in the same transaction; the unique index backs it up.
create or replace function public.create_kudos_once(
  p_slack_request_key text,
  p_giver_id uuid,
  p_recipient_ids uuid[],
  p_points integer[],
  p_value_id uuid,
  p_message text,
  p_source text,
  p_context_permalink text,
  p_timezone text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  k public.kudos;
begin
  if p_slack_request_key is null or p_slack_request_key = '' then
    raise exception 'This Slack request is missing its id. Please try again';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('kudos:' || p_slack_request_key, 0));
  select * into k from public.kudos x where x.slack_request_key = p_slack_request_key and x.giver_id = p_giver_id;
  if found then
    return jsonb_build_object('created', false, 'kudos', to_jsonb(k));
  end if;

  if p_points is null then
    k := public.create_kudos(p_giver_id, p_recipient_ids, p_value_id, p_message, p_source, p_context_permalink);
  else
    k := public.create_kudos_with_points(p_giver_id, p_recipient_ids, p_points, p_value_id, p_message, p_source, p_context_permalink, p_timezone);
  end if;
  update public.kudos x set slack_request_key = p_slack_request_key where x.id = k.id returning * into k;
  return jsonb_build_object('created', true, 'kudos', to_jsonb(k));
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: service role only (the Slack integration, after the signature check)
-- ---------------------------------------------------------------------------

revoke execute on function public.create_kudos(uuid, uuid[], uuid, text, text, text) from public, anon, authenticated;
revoke execute on function public.create_kudos_with_points(uuid, uuid[], integer[], uuid, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.create_kudos_once(text, uuid, uuid[], integer[], uuid, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.claim_slack_event(text) from public, anon, authenticated;
grant execute on function public.create_kudos(uuid, uuid[], uuid, text, text, text) to service_role;
grant execute on function public.create_kudos_with_points(uuid, uuid[], integer[], uuid, text, text, text, text) to service_role;
grant execute on function public.create_kudos_once(text, uuid, uuid[], integer[], uuid, text, text, text, text) to service_role;
grant execute on function public.claim_slack_event(text) to service_role;
