-- GPS distance-based delivery pricing.
--
-- Run this in the Supabase SQL editor. It is idempotent and safe to re-run.
--
-- The Worker is the only writer/reader of vendor coordinates for pricing.
-- Public vendor endpoints must not expose exact store coordinates.

-- ---------------------------------------------------------------------------
-- 1. Vendor pickup coordinates and delivery radius
-- ---------------------------------------------------------------------------
alter table public.vendors
  add column if not exists latitude double precision;

alter table public.vendors
  add column if not exists longitude double precision;

alter table public.vendors
  add column if not exists max_delivery_radius_km numeric(6, 2) not null default 15;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.vendors'::regclass
      and conname = 'vendors_latitude_valid'
  ) then
    alter table public.vendors
      add constraint vendors_latitude_valid
      check (latitude is null or (latitude >= -90 and latitude <= 90)) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.vendors'::regclass
      and conname = 'vendors_longitude_valid'
  ) then
    alter table public.vendors
      add constraint vendors_longitude_valid
      check (longitude is null or (longitude >= -180 and longitude <= 180)) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.vendors'::regclass
      and conname = 'vendors_delivery_radius_valid'
  ) then
    alter table public.vendors
      add constraint vendors_delivery_radius_valid
      check (max_delivery_radius_km > 0 and max_delivery_radius_km <= 100) not valid;
  end if;
end $$;

-- Vendor portal updates its own storefront row. Keep these columns writable
-- explicitly even if table-level grants are tightened later.
grant update (latitude, longitude, max_delivery_radius_km)
  on public.vendors to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Order distance and server pricing breakdown
-- ---------------------------------------------------------------------------
alter table public.orders
  add column if not exists delivery_distance_km numeric(8, 3);

alter table public.orders
  add column if not exists delivery_fee_breakdown jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.orders'::regclass
      and conname = 'orders_delivery_distance_nonnegative'
  ) then
    alter table public.orders
      add constraint orders_delivery_distance_nonnegative
      check (delivery_distance_km is null or delivery_distance_km >= 0) not valid;
  end if;
end $$;

grant select (delivery_distance_km, delivery_fee_breakdown)
  on public.orders to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Saved landmark coordinates for signed-in buyers
-- ---------------------------------------------------------------------------
alter table public.zelo_saved_landmarks
  add column if not exists latitude double precision;

alter table public.zelo_saved_landmarks
  add column if not exists longitude double precision;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.zelo_saved_landmarks'::regclass
      and conname = 'zelo_saved_landmarks_latitude_valid'
  ) then
    alter table public.zelo_saved_landmarks
      add constraint zelo_saved_landmarks_latitude_valid
      check (latitude is null or (latitude >= -90 and latitude <= 90)) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.zelo_saved_landmarks'::regclass
      and conname = 'zelo_saved_landmarks_longitude_valid'
  ) then
    alter table public.zelo_saved_landmarks
      add constraint zelo_saved_landmarks_longitude_valid
      check (longitude is null or (longitude >= -180 and longitude <= 180)) not valid;
  end if;
end $$;

-- Verification:
-- select id, name, latitude, longitude, max_delivery_radius_km from public.vendors;
-- select order_code, delivery_distance_km, delivery_fee_breakdown from public.orders;
-- select label, address, latitude, longitude from public.zelo_saved_landmarks;
