-- Human-readable vendor pickup address.
--
-- The vendor portal stores the shop street / area / landmark alongside the
-- resolved GPS coordinates so vendors do not need to manage raw latitude and
-- longitude values. Nullable for existing stores and safe to re-run.

alter table public.vendors
  add column if not exists pickup_address text;

-- Vendor portals may read and update their own pickup address. The Worker
-- snapshot uses the service role, while public vendor endpoints only select an
-- explicit safe column list and never expose this field.
grant select (pickup_address) on public.vendors to authenticated;
grant update (pickup_address) on public.vendors to authenticated;

-- Verification:
-- select id, name, zone, pickup_address, latitude, longitude,
--        max_delivery_radius_km
-- from public.vendors
-- order by created_at desc
-- limit 5;
