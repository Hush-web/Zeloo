-- Zelo vendor fulfilment guard and payout privacy
--
-- Run this in the Supabase SQL editor after 20261206_vendor_availability.sql.
--
-- 1. Vendors may only move orders forward through the fulfilment flow:
--    paid -> preparing -> ready_for_rider -> in_transit -> delivered.
--    A delivered order is terminal for vendor clients.
-- 2. Payout account details are no longer readable by browser clients through
--    the public vendors table. Vendors read their own full record through a
--    security-definer RPC; admins read all vendor records through an admin RPC.

-- ---------------------------------------------------------------------------
-- 1. Fulfilment status transition guard
-- ---------------------------------------------------------------------------
create or replace function public.zelo_guard_vendor_order_updates()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  old_rank integer;
  new_rank integer;
begin
  if auth.role() is null or auth.role() = 'service_role' or public.is_zelo_admin() then
    return new;
  end if;

  if not exists (
    select 1
    from public.vendors v
    where v.id = old.vendor_id
      and v.owner_id = auth.uid()
  ) then
    raise exception 'Not allowed to update this order';
  end if;

  if new.dispatch_status is distinct from old.dispatch_status then
    old_rank := case old.dispatch_status
      when 'paid' then 0
      when 'preparing' then 1
      when 'ready_for_rider' then 2
      when 'in_transit' then 3
      when 'delivered' then 4
      else null
    end;
    new_rank := case new.dispatch_status
      when 'paid' then 0
      when 'preparing' then 1
      when 'ready_for_rider' then 2
      when 'in_transit' then 3
      when 'delivered' then 4
      else null
    end;

    if old_rank is null or new_rank is null then
      raise exception 'Unknown order status transition';
    end if;
    if new_rank < old_rank then
      raise exception 'Orders cannot move backward in the fulfilment flow';
    end if;
  end if;

  if new.dispatch_status = 'delivered'
     and new.delivery_code_verified is not true then
    raise exception 'Delivery code must be verified before marking delivered';
  end if;

  if (to_jsonb(new) - 'dispatch_status' - 'rider_info' - 'rider_name' - 'rider_phone' - 'updated_at')
     is distinct from
     (to_jsonb(old) - 'dispatch_status' - 'rider_info' - 'rider_name' - 'rider_phone' - 'updated_at') then
    raise exception 'Vendors may only update fulfilment and rider details';
  end if;

  return new;
end;
$$;

drop trigger if exists zelo_guard_vendor_order_updates on public.orders;
create trigger zelo_guard_vendor_order_updates
before update on public.orders
for each row execute function public.zelo_guard_vendor_order_updates();

-- ---------------------------------------------------------------------------
-- 2. Keep vendors from updating another vendor's row
-- ---------------------------------------------------------------------------
create or replace function public.zelo_guard_vendor_self_updates()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() is null or auth.role() = 'service_role' or public.is_zelo_admin() then
    return new;
  end if;

  if old.owner_id is distinct from auth.uid() then
    raise exception 'Not allowed to update this vendor';
  end if;

  if new.owner_id is distinct from old.owner_id then
    raise exception 'Vendor ownership cannot be changed';
  end if;

  return new;
end;
$$;

drop trigger if exists zelo_guard_vendor_self_updates on public.vendors;
create trigger zelo_guard_vendor_self_updates
before update on public.vendors
for each row execute function public.zelo_guard_vendor_self_updates();

-- ---------------------------------------------------------------------------
-- 3. Public vendor columns only
-- ---------------------------------------------------------------------------
revoke select on public.vendors from anon, authenticated;

grant select (
  id,
  owner_id,
  name,
  handle,
  slug,
  bio,
  zone,
  prep_time,
  delivery_fee,
  banner_url,
  rating,
  promo,
  is_active,
  is_accepting_orders,
  opening_time,
  closing_time,
  working_days,
  created_at
) on public.vendors to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Secure RPCs for the vendor and admin portals
-- ---------------------------------------------------------------------------
create or replace function public.zelo_get_my_vendor()
returns public.vendors
language sql
security definer
stable
set search_path = public
as $$
  select *
  from public.vendors
  where owner_id = auth.uid()
  limit 1
$$;

revoke all on function public.zelo_get_my_vendor() from public, anon;
grant execute on function public.zelo_get_my_vendor() to authenticated;

create or replace function public.zelo_admin_list_vendors()
returns setof public.vendors
language plpgsql
security definer
stable
set search_path = public
as $$
begin
  if not public.is_zelo_admin() then
    raise exception 'Not authorized';
  end if;
  return query
    select *
    from public.vendors
    order by created_at desc;
end;
$$;

revoke all on function public.zelo_admin_list_vendors() from public, anon;
grant execute on function public.zelo_admin_list_vendors() to authenticated;

-- Verification
-- select column_name
-- from information_schema.column_privileges
-- where table_schema = 'public'
--   and table_name = 'vendors'
--   and grantee = 'anon'
--   and privilege_type = 'SELECT'
-- order by column_name;
--
-- select public.zelo_get_my_vendor();
-- select * from public.zelo_admin_list_vendors();
