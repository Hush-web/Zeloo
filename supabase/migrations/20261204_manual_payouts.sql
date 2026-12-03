-- Zelo manual payouts & rider settlements
--
-- Run this in the Supabase SQL editor before deploying the matching Worker and
-- admin/vendor portals.
--
-- What this adds:
--   1. Vendor settlement columns on orders: vendor_commission, vendor_payable,
--      payout_status, payout_date.
--   2. Structured rider columns: rider_name, rider_phone.
--   3. Rider settlement columns: rider_payout_status, rider_payout_date.
--   4. A trigger that derives vendor_commission/vendor_payable from the verified
--      items JSONB so every order is recorded even if the Worker patch fails.
--   5. A backfill for existing orders.
--   6. Updated vendor-update guard so vendors can save rider_name/rider_phone.
--   7. Column-level SELECT grants for authenticated (admin/vendor portals),
--      because the phase-2 hardening revoked table-level SELECT.
--
-- Manual payout queries are included at the bottom for reference.

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
alter table public.orders
  add column if not exists vendor_commission integer not null default 0,
  add column if not exists vendor_payable integer not null default 0,
  add column if not exists payout_status text not null default 'pending',
  add column if not exists payout_date timestamptz,
  add column if not exists rider_name text,
  add column if not exists rider_phone text,
  add column if not exists rider_payout_status text not null default 'pending',
  add column if not exists rider_payout_date timestamptz;

-- Phase-2 granted SELECT column-by-column, so new columns must be granted too.
grant select (
  vendor_commission,
  vendor_payable,
  payout_status,
  payout_date,
  rider_name,
  rider_phone,
  rider_payout_status,
  rider_payout_date
) on public.orders to authenticated;

-- Keep the write surface explicit: vendors use dispatch/rider columns, admins
-- use the payout columns. RLS and the guard trigger still decide which rows.
grant update (
  dispatch_status,
  rider_info,
  rider_name,
  rider_phone,
  payout_status,
  payout_date,
  rider_payout_status,
  rider_payout_date
) on public.orders to authenticated;

-- Admins must be able to mark vendor/rider payouts and edit rider details from
-- the dashboard. RLS still restricts this policy to admin_users only.
drop policy if exists "zelo_admins_update_orders" on public.orders;
create policy "zelo_admins_update_orders"
on public.orders
for update
to authenticated
using (public.is_zelo_admin())
with check (public.is_zelo_admin());

-- ---------------------------------------------------------------------------
-- 2. Derive vendor settlement from the verified items JSONB.
--    The Worker stores vendorCommissionNaira on each item. If an older row does
--    not have it, fall back to the same category rates the Worker uses.
-- ---------------------------------------------------------------------------
create or replace function public.zelo_set_order_settlement()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  computed_commission numeric := 0;
  items_json jsonb;
begin
  items_json := case
    when new.items is null then '[]'::jsonb
    when jsonb_typeof(new.items::jsonb) = 'array' then new.items::jsonb
    else '[]'::jsonb
  end;

  select coalesce(sum(
    coalesce(
      nullif(item->>'vendorCommissionNaira', '')::numeric,
      round(
        coalesce(nullif(item->>'price', '')::numeric, 0) *
        coalesce(nullif(item->>'qty', '')::numeric, 1) *
        case
          when lower(coalesce(item->>'category', ''))
            ~ '(food|meal|restaurant|kitchen|shawarma|snack|bakery)' then 0.15
          else 0.10
        end
      )
    )
  ), 0)
  into computed_commission
  from jsonb_array_elements(items_json) as item;

  new.vendor_commission := greatest(0, round(computed_commission))::integer;
  new.vendor_payable := greatest(0, coalesce(new.subtotal, 0) - new.vendor_commission)::integer;

  if new.payout_status is null then
    new.payout_status := 'pending';
  end if;
  if new.rider_payout_status is null then
    new.rider_payout_status := 'pending';
  end if;

  return new;
end;
$$;

drop trigger if exists zelo_set_order_settlement on public.orders;
create trigger zelo_set_order_settlement
before insert or update of items, subtotal on public.orders
for each row execute function public.zelo_set_order_settlement();

-- ---------------------------------------------------------------------------
-- 3. Backfill existing orders that still have zeroed settlement values.
-- ---------------------------------------------------------------------------
update public.orders o
set vendor_commission = calc.commission,
    vendor_payable = greatest(0, coalesce(o.subtotal, 0) - calc.commission)::integer
from (
  select
    o2.id,
    coalesce(sum(
      coalesce(
        nullif(item->>'vendorCommissionNaira', '')::numeric,
        round(
          coalesce(nullif(item->>'price', '')::numeric, 0) *
          coalesce(nullif(item->>'qty', '')::numeric, 1) *
          case
            when lower(coalesce(item->>'category', ''))
              ~ '(food|meal|restaurant|kitchen|shawarma|snack|bakery)' then 0.15
            else 0.10
          end
        )
      )
    ), 0)::integer as commission
  from public.orders o2
  cross join lateral jsonb_array_elements(
    case
      when o2.items is null then '[]'::jsonb
      when jsonb_typeof(o2.items::jsonb) = 'array' then o2.items::jsonb
      else '[]'::jsonb
    end
  ) as item
  group by o2.id
) calc
where o.id = calc.id
  and coalesce(o.subtotal, 0) > 0
  and o.vendor_commission = 0
  and o.vendor_payable = 0;

-- Orders with no items still need a payable recorded.
update public.orders
set vendor_payable = greatest(0, coalesce(subtotal, 0) - vendor_commission)::integer
where coalesce(subtotal, 0) > 0
  and vendor_payable = 0
  and vendor_commission = 0;

-- ---------------------------------------------------------------------------
-- 4. Vendors may now save rider_name and rider_phone in addition to the
--    existing fulfilment fields. Everything else stays locked.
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
  -- verified by the Worker (service role).
  if new.dispatch_status = 'delivered'
     and new.delivery_code_verified is not true then
    raise exception 'Delivery code must be verified before marking delivered';
  end if;

  -- Ignore the fulfilment/rider fields (and updated_at if present), then require
  -- everything else to be unchanged. This prevents vendors from changing
  -- payout_status, vendor_payable, delivery_fee, etc.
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
-- 5. Helpful indexes for the admin payout lists.
-- ---------------------------------------------------------------------------
create index if not exists idx_orders_vendor_payout_pending
  on public.orders (vendor_id)
  where dispatch_status = 'delivered'
    and coalesce(payout_status, 'pending') <> 'paid';

create index if not exists idx_orders_rider_payout_pending
  on public.orders (rider_phone)
  where dispatch_status = 'delivered'
    and coalesce(rider_payout_status, 'pending') <> 'paid';

-- ---------------------------------------------------------------------------
-- Manual payout queries (for reference / SQL editor use)
-- ---------------------------------------------------------------------------
--
-- Vendor pending balances:
--
-- select
--   v.id as vendor_id,
--   v.name as vendor_name,
--   v.payout_bank,
--   v.payout_acct_name,
--   v.payout_acct_last4,
--   count(o.id) as order_count,
--   sum(o.vendor_payable) as pending_balance
-- from public.orders o
-- join public.vendors v on v.id = o.vendor_id
-- where o.dispatch_status = 'delivered'
--   and coalesce(o.payout_status, 'pending') <> 'paid'
-- group by v.id, v.name, v.payout_bank, v.payout_acct_name, v.payout_acct_last4
-- order by pending_balance desc;
--
-- Rider pending settlements:
--
-- select
--   coalesce(nullif(btrim(o.rider_phone), ''), 'Unassigned') as rider_phone,
--   coalesce(max(nullif(btrim(o.rider_name), '')), 'Unassigned rider') as rider_name,
--   count(o.id) as delivery_count,
--   sum(o.delivery_fee) as pending_total
-- from public.orders o
-- where o.dispatch_status = 'delivered'
--   and coalesce(o.rider_payout_status, 'pending') <> 'paid'
-- group by coalesce(nullif(btrim(o.rider_phone), ''), 'Unassigned')
-- order by pending_total desc;
