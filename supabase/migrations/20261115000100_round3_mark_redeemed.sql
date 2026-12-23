-- Round 3: "Mark redeemed" for prizes an admin hands over themselves (custom prizes such as a
-- team lunch or extra PTO, and donations). Repo file only; apply it with the other pending
-- migrations, after 20261112000200_bulk_points.sql.
--
-- One step instead of "Mark ordered" then "Mark delivered": redeem_redemption() runs the same
-- transition_redemption() steps (approved -> ordered -> delivered) in one transaction, so the
-- held points become one final spend at "ordered" exactly as before, and nothing is left half
-- done. A repeat after it's done changes nothing (no second spend) and says so
-- ({"redeemed": false, ...}), so the app sends one DM, not two. Gift cards and apparel keep
-- their own steps, so it refuses them. Additive: one new function, no table changes.

create or replace function public.redeem_redemption(
  p_redemption_id uuid,
  p_actor text,
  p_provider_ref text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r public.redemptions;
  prize_type text;
begin
  select * into r from public.redemptions x where x.id = p_redemption_id for update;
  if not found then
    raise exception 'Redemption not found';
  end if;

  select z.type into prize_type from public.prizes z where z.id = r.prize_id;
  if prize_type is null or prize_type not in ('custom', 'donation') then
    raise exception 'Only custom prizes and donations are marked redeemed in one step';
  end if;

  -- Already redeemed (a double click, or a second tab): nothing to do, nothing spent again.
  if r.status = 'delivered' then
    return jsonb_build_object('redeemed', false, 'redemption', to_jsonb(r));
  end if;

  if r.status = 'approved' then
    -- The hold becomes the final spend here, once.
    r := public.transition_redemption(r.id, 'ordered', p_actor, null, null, null, p_provider_ref);
  end if;

  -- Older requests may already be ordered (or shipped) from before this step existed.
  if r.status in ('ordered', 'shipped') then
    r := public.transition_redemption(r.id, 'delivered', p_actor, null, null, null, p_provider_ref);
    return jsonb_build_object('redeemed', true, 'redemption', to_jsonb(r));
  end if;

  raise exception 'Only approved requests can be marked redeemed (this one is %)', r.status;
end;
$$;

revoke execute on function public.redeem_redemption(uuid, text, text) from public, anon, authenticated;
grant execute on function public.redeem_redemption(uuid, text, text) to service_role;
