-- Zelo security hardening — phase 2 (run after the phase-1 migration and the
-- current Worker/frontend deploy)
--
-- What this does:
--   1. Restricts vendor order updates to fulfilment columns only.
--   2. Revokes excess table privileges from anon/authenticated.
--   3. Revokes anon/authenticated execute on track_zelo_order and grants it to
--      service_role only.
--
-- The Worker already tries the service role first for tracking and falls back
-- to anon. Run the tracking revoke only after confirming /api/track still
-- returns 200 after this deploy.
--
-- Run in the Supabase SQL editor.

-- ---------------------------------------------------------------------------
-- 1. Vendors may only update dispatch_status and rider_info on their orders.
--    Service role (Worker) and admins keep full access. This prevents a vendor
--    from directly setting delivery_code_verified, total_amount, status, etc.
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
-- 2. Remove privileges that RLS does not protect or that the app never uses.
--    RLS still governs row access; these revokes are defense-in-depth.
-- ---------------------------------------------------------------------------

-- admin_users: anon gets nothing; authenticated keeps SELECT for the admin gate.
revoke all on public.admin_users from anon;
revoke insert, update, delete, truncate, references, trigger
  on public.admin_users from authenticated;

-- orders: anon gets nothing; authenticated keeps SELECT + UPDATE (RLS + trigger).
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
-- 3. Tracking RPC: service role only.
--    Prerequisite: phase 1 granted service_role and the Worker tries service
--    role first. Confirm /api/track still works before/after this block.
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

-- 2a. Trigger exists.
select tgname
from pg_trigger
where tgname = 'zelo_guard_vendor_order_updates';

-- 2b. Remaining grants on the write surface.
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('orders', 'products', 'vendors', 'admin_users')
  and grantee in ('anon', 'authenticated', 'service_role')
order by table_name, grantee, privilege_type;

-- 2c. Function privileges after the tracking revoke.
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
