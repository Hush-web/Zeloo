-- Zelo vendor availability & working hours
--
-- Run this in the Supabase SQL editor after 20261205_payout_tabs_vendor_accounts.sql.
-- is_active remains the admin approval/suspension switch. These columns let a
-- vendor temporarily stop accepting orders and publish their normal hours.
--
-- working_days uses JavaScript's getDay() convention: 0 = Sunday ... 6 = Saturday.
-- The Worker checks these values in Africa/Lagos before quote/checkout.

alter table public.vendors
  add column if not exists is_accepting_orders boolean not null default true,
  add column if not exists opening_time time not null default '08:00',
  add column if not exists closing_time time not null default '22:00',
  add column if not exists working_days smallint[] not null default '{0,1,2,3,4,5,6}';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.vendors'::regclass
      and conname = 'vendors_working_days_valid'
  ) then
    alter table public.vendors
      add constraint vendors_working_days_valid
      check (working_days <@ array[0,1,2,3,4,5,6]::smallint[]) not valid;
  end if;
end $$;

-- Column grants keep the browser portals working even if the table-level grant
-- was tightened to an explicit column list.
grant select (is_accepting_orders, opening_time, closing_time, working_days)
  on public.vendors to anon, authenticated;
grant update (is_accepting_orders, opening_time, closing_time, working_days)
  on public.vendors to authenticated;

-- Verification:
-- select id, name, is_active, is_accepting_orders, opening_time, closing_time, working_days
-- from public.vendors
-- order by created_at desc;
