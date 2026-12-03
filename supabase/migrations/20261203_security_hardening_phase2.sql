-- Zelo security hardening — phase 2 (run before deploying the matching Worker)
--
-- What this does:
--   1. Restricts vendor order updates to fulfilment columns only and prevents a
--      vendor from marking an order delivered without code verification.
--   2. Requires new stores to start inactive and prevents a vendor from
--      activating their own store; only an admin or service role can activate.
--   3. Makes the delivery_code column able to hold a SHA-256 hash, removes
--      legacy digit-only constraints, and hides the column from authenticated
--      browser clients (vendor/admin portals).
--   4. Revokes excess table privileges from anon/authenticated.
--   5. Revokes anon/authenticated execute on track_zelo_order and grants it to
--      service_role only.
--
-- IMPORTANT: run this before deploying the Worker that stores a 64-character
-- delivery-code hash. The Worker still supports legacy four-digit plaintext
-- codes, but new orders require this column to be text.
--
-- Also check verification query 2e: create_zelo_order(p_delivery_code ...)
-- must accept text, not integer, or the hash cannot be inserted.
--
-- Run in the Supabase SQL editor.

-- ---------------------------------------------------------------------------
-- 1. Vendor order updates: fulfilment fields only, no unverified "delivered".
--    Service role (Worker) and admins keep full access.
-- ---------------------------------------------------------------------------
create or replace function public.zelo_guard_vendor_order_updates()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- SQL-editor/admin contexts have no JWT role; allow them.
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

  -- A vendor cannot mark an order delivered until the delivery code has been
  -- verified by the Worker (service role). This is checked before the general
  -- column-diff check so the error is explicit.
  if new.dispatch_status = 'delivered'
     and new.delivery_code_verified is not true then
    raise exception 'Delivery code must be verified before marking delivered';
  end if;

  -- Ignore the two fulfilment fields (and updated_at if present), then require
  -- everything else to be unchanged.
  if (to_jsonb(new) - 'dispatch_status' - 'rider_info' - 'updated_at')
     is distinct from
     (to_jsonb(old) - 'dispatch_status' - 'rider_info' - 'updated_at') then
    raise exception 'Vendors may only update dispatch_status and rider_info';
  end if;

  return new;
end;
$$;

drop trigger if exists zelo_guard_vendor_order_updates on public.orders;
create trigger zelo_guard_vendor_order_updates
before update on public.orders
for each row execute function public.zelo_guard_vendor_order_updates();

-- ---------------------------------------------------------------------------
-- 2. Vendor activation: new stores start inactive; vendors cannot self-approve.
--    Admins and the service role can activate. The vendor portal inserts
--    is_active = false and the admin approves after payout setup.
-- ---------------------------------------------------------------------------
create or replace function public.zelo_guard_vendor_activation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Activation always requires a payout destination, even for admins and the
  -- service role. Existing active stores with a null subaccount are not touched
  -- unless they are being activated or re-activated.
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

-- ---------------------------------------------------------------------------
-- 3. Delivery code storage: allow a 64-char hash, remove digit-only checks,
--    and hide the column from authenticated browser clients.
--    New orders store sha256(code); legacy orders keep a plaintext fallback
--    until they are verified once, then the Worker rewrites them as a hash.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select conname
    from pg_constraint
    where conrelid = 'public.orders'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%delivery_code%'
  loop
    execute format('alter table public.orders drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.orders alter column delivery_code type text;

-- New rows may hold either a 64-char sha256 hash or a legacy 4-6 digit code.
-- NOT VALID avoids failing on any malformed historical row; validate later once
-- the legacy rows have been drained or fixed.
alter table public.orders
  add constraint orders_delivery_code_format
  check (
    delivery_code is null
    or delivery_code ~ '^[0-9a-f]{64}$'
    or delivery_code ~ '^[0-9]{4,6}$'
  ) not valid;

do $$
declare
  cols text;
begin
  select string_agg(quote_ident(column_name), ', ')
  into cols
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'orders'
    and column_name <> 'delivery_code';

  if cols is null then
    raise exception 'Could not build the orders column list';
  end if;

  execute 'revoke select on public.orders from authenticated';
  execute 'revoke select (delivery_code) on public.orders from anon, authenticated';
  execute format('grant select (%s) on public.orders to authenticated', cols);
end $$;

-- ---------------------------------------------------------------------------
-- 4. Remove privileges that RLS does not protect or that the app never uses.
--    RLS still governs row access; these revokes are defense-in-depth.
-- ---------------------------------------------------------------------------

-- admin_users: anon gets nothing; authenticated keeps SELECT for the admin gate.
revoke all on public.admin_users from anon;
revoke insert, update, delete, truncate, references, trigger
  on public.admin_users from authenticated;

-- orders: anon gets nothing; authenticated keeps SELECT (except delivery_code)
-- and UPDATE (RLS + trigger).
revoke all on public.orders from anon;
revoke insert, delete, truncate, references, trigger
  on public.orders from authenticated;

-- products: anon keeps SELECT; authenticated keeps SELECT/INSERT/UPDATE/DELETE.
revoke insert, update, delete, truncate, references, trigger
  on public.products from anon;
revoke truncate, references, trigger
  on public.products from authenticated;

-- vendors: anon keeps SELECT; authenticated keeps SELECT/INSERT/UPDATE.
revoke insert, update, delete, truncate, references, trigger
  on public.vendors from anon;
revoke delete, truncate, references, trigger
  on public.vendors from authenticated;

-- ---------------------------------------------------------------------------
-- 5. Tracking RPC: service role only.
--    Prerequisite: phase 1 granted service_role and the Worker tries service
--    role first. Confirm /api/track still works after this block.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select p.oid
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'track_zelo_order'
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', r.oid::regprocedure);
    execute format('grant execute on function %s to service_role', r.oid::regprocedure);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Verification. Paste the output of these queries.
-- ---------------------------------------------------------------------------

-- 2a. Triggers exist.
select tgname
from pg_trigger
where tgname in ('zelo_guard_vendor_order_updates', 'zelo_guard_vendor_activation')
order by tgname;

-- 2b. Remaining grants on the write surface.
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('orders', 'products', 'vendors', 'admin_users')
  and grantee in ('anon', 'authenticated', 'service_role')
order by table_name, grantee, privilege_type;

-- 2c. Delivery code column type, format constraint, and browser-client visibility.
select
  column_name,
  data_type,
  has_column_privilege('authenticated', 'public.orders', column_name, 'SELECT')
    as authenticated_can_select
from information_schema.columns
where table_schema = 'public'
  and table_name = 'orders'
  and column_name = 'delivery_code';

select conname, convalidated
from pg_constraint
where conrelid = 'public.orders'::regclass
  and conname = 'orders_delivery_code_format';

-- 2d. Function privileges after the tracking revoke.
select
  p.oid::regprocedure as signature,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
  has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_can_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('create_zelo_order', 'track_zelo_order', 'redact_delivered_order_pii')
order by p.proname;

-- 2e. Order RPC signature. p_delivery_code must accept text before the Worker
-- sends a 64-character hash. If this shows integer, update the RPC first.
select
  p.oid::regprocedure as signature,
  pg_get_function_arguments(p.oid) as arguments
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'create_zelo_order';

-- 2f. Active stores without a payout destination. These must be fixed before
-- launch or checkout will create orders with a null subaccount.
select id, name, is_active, paystack_subaccount_code
from public.vendors
where is_active is true
  and nullif(btrim(coalesce(paystack_subaccount_code, '')), '') is null
order by name;
