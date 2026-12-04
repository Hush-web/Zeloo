-- Block 1: rider whitelist fix
create or replace function public.zelo_guard_vendor_order_updates()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.role() is null or auth.role() = 'service_role' or public.is_zelo_admin() then
    return new;
  end if;
  if not exists (
    select 1 from public.vendors v
    where v.id = old.vendor_id and v.owner_id = auth.uid()
  ) then
    raise exception 'Not allowed to update this order';
  end if;
  if new.dispatch_status = 'delivered' and new.delivery_code_verified is not true then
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

-- Block 2: vendor activation guard
create or replace function public.zelo_guard_vendor_activation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.is_active is true
       and nullif(btrim(coalesce(new.paystack_subaccount_code, '')), '') is null then
      raise exception 'Store needs a Paystack subaccount before activation';
    end if;
  elsif new.is_active is true
        and old.is_active is distinct from true
        and nullif(btrim(coalesce(new.paystack_subaccount_code, '')), '') is null then
    raise exception 'Store needs a Paystack subaccount before activation';
  end if;
  if auth.role() is null or auth.role() = 'service_role' or public.is_zelo_admin() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.is_active is not false then
      raise exception 'New stores must be created inactive and reviewed before activation';
    end if;
    return new;
  end if;
  if new.is_active is distinct from old.is_active then
    raise exception 'Only Zelo admins can change store activation';
  end if;
  return new;
end;
$$;
drop trigger if exists zelo_guard_vendor_activation on public.vendors;
create trigger zelo_guard_vendor_activation
before insert or update on public.vendors
for each row execute function public.zelo_guard_vendor_activation();

-- Block 3: delivery_code hash storage (safe — Worker reads it via service_role or RPC)
do $$
declare r record;
begin
  for r in
    select conname from pg_constraint
    where conrelid = 'public.orders'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%delivery_code%'
  loop
    execute format('alter table public.orders drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.orders alter column delivery_code type text;

alter table public.orders
  add constraint orders_delivery_code_format
  check (
    delivery_code is null
    or delivery_code ~ '^[0-9a-f]{64}$'
    or delivery_code ~ '^[0-9]{4,6}$'
  ) not valid;

-- Block 4: hide delivery_code from browser clients
do $$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ')
  into cols
  from information_schema.columns
  where table_schema = 'public' and table_name = 'orders' and column_name <> 'delivery_code';
  if cols is null then raise exception 'Could not build column list'; end if;
  execute 'revoke select on public.orders from authenticated';
  execute 'revoke select (delivery_code) on public.orders from anon, authenticated';
  execute format('grant select (%s) on public.orders to authenticated', cols);
end $$;

-- Block 5: defense-in-depth table revokes (no client impact)
revoke all on public.admin_users from anon;
revoke insert, update, delete, truncate, references, trigger on public.admin_users from authenticated;
revoke all on public.orders from anon;
revoke insert, delete, truncate, references, trigger on public.orders from authenticated;
revoke insert, update, delete, truncate, references, trigger on public.products from anon;
revoke truncate, references, trigger on public.products from authenticated;
revoke insert, update, delete, truncate, references, trigger on public.vendors from anon;
revoke delete, truncate, references, trigger on public.vendors from authenticated;

-- Block 6: payout revert guard + batch column
alter table public.orders add column if not exists payout_batch_id uuid;

create or replace function public.zelo_guard_payout_revert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.payout_status = 'paid' and new.payout_status is distinct from 'paid' then
    raise exception 'Cannot revert a paid vendor payout';
  end if;
  if old.rider_payout_status = 'paid' and new.rider_payout_status is distinct from 'paid' then
    raise exception 'Cannot revert a paid rider settlement';
  end if;
  return new;
end;
$$;
drop trigger if exists zelo_guard_payout_revert on public.orders;
create trigger zelo_guard_payout_revert
before update on public.orders
for each row execute function public.zelo_guard_payout_revert();