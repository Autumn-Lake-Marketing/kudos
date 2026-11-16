-- Kudos review fixes: a vendor order stays with its vendor, and is sent once. Repo file only:
-- apply it by hand when Avi says so (see the README). Replaces one trigger function (same
-- trigger) and adds one service-role function; no table changes, safe to run more than once.
--
-- (review F19) claim_redemption_provider(): before calling the vendor, the app claims the
-- attempt with a compare-and-set on the vendor status it read. Of two "Mark ordered" clicks at
-- once only one gets the claim (and calls Tremendous); the other is told it's already in progress.
--
-- (review F10) Once a vendor (Tremendous) has an order reference on a redemption, nothing may
-- replace it: a hand-placed "Mark ordered" with its own reference used to overwrite it, losing
-- track of the gift card that was really bought. The guard below refuses that (the app keeps the
-- vendor's reference and puts a hand reference in the note), on top of the existing rules: no
-- decline while a vendor order is open, no hand-placed order while one is pending.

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
  if old.provider <> 'manual' and old.provider_ref is not null and new.provider_ref is distinct from old.provider_ref then
    raise exception 'This redemption already has % order %, so its reference can''t be replaced', initcap(old.provider), old.provider_ref;
  end if;
  return new;
end;
$$;

revoke execute on function public.redemptions_vendor_guard() from public, anon, authenticated;

-- Marks a vendor attempt as in flight ("pending"), only if the vendor status is still the one the
-- caller saw (null = never sent, or "failed" = the last attempt failed for certain).
create or replace function public.claim_redemption_provider(
  p_redemption_id uuid,
  p_provider text,
  p_expected_status text,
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
  if p_expected_status is not null and p_expected_status <> 'failed' then
    raise exception 'Only a request that was never sent, or whose last attempt failed, can be sent to the vendor';
  end if;
  select * into r from public.redemptions x where x.id = p_redemption_id for update;
  if not found then
    raise exception 'Redemption not found';
  end if;
  if r.provider_status is distinct from p_expected_status then
    raise exception 'This request is already being ordered from %. Refresh in a moment to see where it stands', initcap(coalesce(nullif(r.provider, 'manual'), p_provider));
  end if;
  return public.record_redemption_provider(p_redemption_id, p_provider, 'pending', null, p_message);
end;
$$;

revoke execute on function public.claim_redemption_provider(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.claim_redemption_provider(uuid, text, text, text) to service_role;
