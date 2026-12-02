-- Zelo security hardening — phase 1 (safe to run repeatedly)
--
-- This closes the known privileged-RPC bypass and payment replay race without
-- changing the vendor/admin table-write policies. Run the inspection queries
-- at the bottom afterwards and share the output so phase 2 (RLS writes) can be
-- written against the real policy names.
--
-- Run this in the Supabase SQL editor.

-- 1. Payment replay protection.
--    The application already checks for a reused paystack_ref, but concurrent
--    requests can still race past that check. Skip the index if duplicates
--    already exist; resolve those rows first, then rerun.
do $$
begin
  if exists (
    select 1
    from public.orders
    where paystack_ref is not null
    group by paystack_ref
    having count(*) > 1
  ) then
    raise notice 'Skipping orders_paystack_ref_key: duplicate paystack_ref rows exist.';
  else
    execute 'create unique index if not exists orders_paystack_ref_key
             on public.orders (paystack_ref)
             where paystack_ref is not null';
  end if;
end $$;

-- 2. Stop anon/authenticated from creating orders or redacting PII through the
--    old RPCs. The Worker uses the service role for both.
do $$
declare
  r record;
begin
  for r in
    select p.oid
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('create_zelo_order', 'redact_delivered_order_pii')
  loop
    -- Functions grant EXECUTE to PUBLIC by default; revoke that too, not just
    -- the named roles, otherwise anon can still call the function.
    execute format('revoke execute on function %s from public, anon, authenticated', r.oid::regprocedure);
    execute format('grant execute on function %s to service_role', r.oid::regprocedure);
  end loop;
end $$;

-- 3. Allow the Worker to call tracking with the service role. The Worker tries
--    service_role first and falls back to anon, so tracking keeps working
--    during rollout. Phase 2 will revoke anon once this is verified.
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
    execute format('grant execute on function %s to service_role', r.oid::regprocedure);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Verification / phase-2 inspection. Paste the output of these queries.
-- ---------------------------------------------------------------------------

-- 2a. Confirm the unique index exists.
select indexname
from pg_indexes
where schemaname = 'public'
  and tablename = 'orders'
  and indexname = 'orders_paystack_ref_key';

-- 2b. Confirm anon/authenticated no longer have execute on the privileged RPCs.
select
  p.oid::regprocedure as signature,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
  has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_can_execute,
  p.proacl
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('create_zelo_order', 'track_zelo_order', 'redact_delivered_order_pii')
order by p.proname;

-- 2c. RLS status for the write surface.
select
  c.relname,
  c.relrowsecurity,
  c.relforcerowsecurity
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('orders', 'products', 'vendors', 'stores', 'admin_users')
order by c.relname;

-- 2d. Existing policies.
select
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('orders', 'products', 'vendors', 'stores', 'admin_users')
order by tablename, policyname;

-- 2e. Table grants for anon/authenticated/service_role.
select
  table_name,
  grantee,
  privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('orders', 'products', 'vendors', 'stores', 'admin_users')
  and grantee in ('anon', 'authenticated', 'service_role')
order by table_name, grantee, privilege_type;
