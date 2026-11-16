-- Kudos review fixes: a vendor order stays with its vendor. Repo file only: apply it by hand when
-- Avi says so (see the README). Replaces one trigger function (same trigger); no table changes,
-- safe to run more than once.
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
