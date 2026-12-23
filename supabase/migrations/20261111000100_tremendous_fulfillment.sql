-- Kudos: gift cards fulfilled through Tremendous (sandbox first). Additive only: new columns,
-- one service-role function and one guard trigger. No new tables, no policy changes, nothing
-- outside the Kudos tables. Repo file only: apply it by hand when Avi says so (see the README).
--
-- The points rules don't change. A vendor order still moves the redemption through the same
-- transition_redemption() steps: approved (hold kept) -> ordered (the hold becomes one final
-- spend) -> shipped (the reward link is saved in redemption_codes). A vendor attempt that fails
-- or is still waiting at the vendor leaves the redemption at approved, with the hold kept.

-- ---------------------------------------------------------------------------
-- Product mapping: which Tremendous product a gift-card amount is bought as
-- ---------------------------------------------------------------------------

-- Null = not mapped: with Tremendous off that changes nothing (gift cards are bought by hand);
-- with it on, ordering that amount is refused until it's mapped. Tremendous product ids are 4-20
-- capital letters/digits.
-- Admins set it through the existing prize_denominations admin policies; members can read it
-- along with the rest of a published prize (it's a catalogue id, not a secret).
alter table public.prize_denominations
  add column tremendous_product_id text
    check (tremendous_product_id is null or tremendous_product_id ~ '^[A-Z0-9]{4,20}$');

-- ---------------------------------------------------------------------------
-- The latest vendor attempt on a redemption
-- ---------------------------------------------------------------------------

-- provider_status: null = no vendor attempt (manual fulfillment)
--   pending: sent to the vendor (or waiting for its approval / payment); not spent yet
--   placed:  the vendor completed the order (it's being, or has been, marked ordered)
--   failed:  the last attempt failed; provider_message says why, in words safe to show an admin
-- provider_message: the failure reason, or the vendor's waiting state (e.g. PENDING APPROVAL).
--   Never a key, a reward link or a code. Covered by the existing redemptions select policy
--   (the requester and admins), like provider and provider_ref.
alter table public.redemptions
  add column provider_status text check (provider_status in ('pending', 'placed', 'failed')),
  add column provider_message text check (char_length(provider_message) <= 500),
  add column provider_updated_at timestamptz,
  add check (provider_status is null or provider <> 'manual');

-- ---------------------------------------------------------------------------
-- Recording a vendor attempt (service role only)
-- ---------------------------------------------------------------------------

-- Saves the state of a vendor order on an approved or ordered redemption. It never touches
-- points, stock or status: those still change only in transition_redemption(). Once placed
-- (completed and paid at the vendor) it stays placed.
create or replace function public.record_redemption_provider(
  p_redemption_id uuid,
  p_provider text,
  p_status text,
  p_provider_ref text,
  p_message text
)
returns public.redemptions
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r public.redemptions;
begin
  select * into r from public.redemptions x where x.id = p_redemption_id for update;
  if not found then
    raise exception 'Redemption not found';
  end if;
  if p_provider is null or p_provider not in ('tremendous', 'printful') then
    raise exception 'Unknown fulfillment provider';
  end if;
  if p_status is null or p_status not in ('pending', 'placed', 'failed') then
    raise exception 'Unknown fulfillment provider status';
  end if;
  if r.status not in ('approved', 'ordered') then
    raise exception 'Only approved or ordered redemptions go to a fulfillment provider (this one is %)', r.status;
  end if;
  -- A completed vendor order was paid for: it never goes back to pending or failed.
  if r.provider_status = 'placed' and p_status <> 'placed' then
    raise exception 'That % order was already completed, so it can''t go back to %', r.provider, p_status;
  end if;

  update public.redemptions x set
    provider = p_provider,
    provider_status = p_status,
    provider_ref = coalesce(nullif(btrim(coalesce(p_provider_ref, '')), ''), x.provider_ref),
    provider_message = left(nullif(btrim(coalesce(p_message, '')), ''), 500),
    provider_updated_at = now(),
    updated_at = now()
  where x.id = r.id
  returning * into r;

  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- Guard: no decline or hand-placed order while a vendor order is open
-- ---------------------------------------------------------------------------

-- While a vendor order is pending (or already placed but not yet marked ordered), declining
-- would return points for a gift card that may still be bought, and marking it ordered by hand
-- could buy it twice. transition_redemption() updates the locked row, so this check runs inside
-- the same transaction as the ledger entry it would otherwise add.
create or replace function public.redemptions_vendor_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'approved' and new.status = 'declined' and old.provider_status in ('pending', 'placed') then
    raise exception 'A % order is open for this redemption, so it can''t be declined yet. Check its status first', initcap(old.provider);
  end if;
  if old.status = 'approved' and new.status = 'ordered' and old.provider_status = 'pending' then
    raise exception 'A % order is still pending for this redemption. Check its status instead of ordering it again', initcap(old.provider);
  end if;
  return new;
end;
$$;
create trigger redemptions_vendor_guard before update on public.redemptions
  for each row execute function public.redemptions_vendor_guard();

-- ---------------------------------------------------------------------------
-- Grants: service role only
-- ---------------------------------------------------------------------------

revoke execute on function public.record_redemption_provider(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_redemption_provider(uuid, text, text, text, text) to service_role;
revoke execute on function public.redemptions_vendor_guard() from public, anon, authenticated;
