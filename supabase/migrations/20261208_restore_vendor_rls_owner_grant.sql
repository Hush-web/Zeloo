-- Restore the vendor owner column grant required by existing RLS policies.
--
-- 20261207 revoked table-level SELECT on public.vendors and re-granted only the
-- public storefront columns. Existing products/orders policies still reference
-- public.vendors.owner_id, so anon/authenticated requests failed with
-- "permission denied for table vendors" and marketplace listings disappeared.
--
-- owner_id is a Supabase Auth UUID, not a payout secret. Payout account details
-- remain hidden; vendors and admins read them through the security-definer RPCs.

grant select (owner_id) on public.vendors to anon, authenticated;

-- Verification:
-- select id, name, is_active from public.vendors order by created_at desc limit 5;
-- select id, vendor_id, name from public.products order by created_at desc limit 5;
