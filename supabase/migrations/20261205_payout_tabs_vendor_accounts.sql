-- Zelo payout tabs & vendor account numbers
--
-- Run this in the Supabase SQL editor. It is idempotent and safe to run after
-- 20261204_manual_payouts.sql.
--
-- Adds/confirms the columns used by the "Payouts & Ledger" tab and stores the
-- vendor's full payout account number so admins can copy it for manual bank
-- transfers. Existing vendors only have the last four digits on file; they must
-- re-save their payout details once to populate payout_acct_number.

alter table public.orders
  add column if not exists payout_status text not null default 'pending',
  add column if not exists payout_date timestamptz,
  add column if not exists rider_payout_status text not null default 'pending',
  add column if not exists rider_payout_date timestamptz;

-- Keep the other settlement columns present if 20261204 was skipped.
alter table public.orders
  add column if not exists vendor_commission integer not null default 0,
  add column if not exists vendor_payable integer not null default 0,
  add column if not exists rider_name text,
  add column if not exists rider_phone text;

alter table public.vendors
  add column if not exists payout_acct_number text;

-- Column-level grants for the browser portals.
grant select (
  payout_status,
  payout_date,
  rider_payout_status,
  rider_payout_date,
  vendor_commission,
  vendor_payable,
  rider_name,
  rider_phone
) on public.orders to authenticated;

grant update (
  payout_status,
  payout_date,
  rider_payout_status,
  rider_payout_date,
  rider_name,
  rider_phone,
  rider_info,
  dispatch_status
) on public.orders to authenticated;

grant select (payout_acct_number) on public.vendors to authenticated;
grant update (payout_acct_number) on public.vendors to authenticated;

-- Verification
-- select column_name, data_type, column_default
-- from information_schema.columns
-- where table_schema = 'public'
--   and table_name = 'orders'
--   and column_name in ('payout_status', 'payout_date', 'rider_payout_status', 'rider_payout_date');
--
-- select column_name, data_type
-- from information_schema.columns
-- where table_schema = 'public'
--   and table_name = 'vendors'
--   and column_name = 'payout_acct_number';
