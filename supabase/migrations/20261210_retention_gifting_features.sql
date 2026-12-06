-- Zelo retention & gifting features
--
-- Run this in the Supabase SQL editor. It is idempotent and safe to re-run.
--
-- Adds:
--   1. Gift / meal-drop fields on orders.
--   2. Stable buyer phone hash for loyalty/referral matching.
--   3. Saved buyer landmarks for signed-in buyers.
--   4. Delivery credits (5th-order loyalty perk and referral rewards).
--   5. Shareable group carts with per-person item breakdowns.
--
-- All new tables are Worker/service-role only. No anon or authenticated table
-- grants are added for credits, referral codes, group carts, or gift tokens.

-- ---------------------------------------------------------------------------
-- 1. Order gift + retention columns
-- ---------------------------------------------------------------------------
alter table public.orders
  add column if not exists is_gift boolean not null default false;

alter table public.orders
  add column if not exists recipient_name text;

alter table public.orders
  add column if not exists recipient_phone text;

alter table public.orders
  add column if not exists gift_message text;

alter table public.orders
  add column if not exists gift_track_token text;

alter table public.orders
  add column if not exists buyer_phone_hash text;

alter table public.orders
  add column if not exists referred_by_code text;

alter table public.orders
  add column if not exists loyalty_discount_naira integer not null default 0;

alter table public.orders
  add column if not exists group_breakdown jsonb;

alter table public.orders
  drop constraint if exists orders_gift_message_length;

alter table public.orders
  add constraint orders_gift_message_length
  check (gift_message is null or char_length(gift_message) <= 240);

alter table public.orders
  drop constraint if exists orders_loyalty_discount_nonnegative;

alter table public.orders
  add constraint orders_loyalty_discount_nonnegative
  check (loyalty_discount_naira >= 0);

create unique index if not exists orders_gift_track_token_key
  on public.orders (gift_track_token)
  where gift_track_token is not null;

create index if not exists orders_buyer_email_hash_idx
  on public.orders (buyer_email_hash);

create index if not exists orders_buyer_phone_hash_idx
  on public.orders (buyer_phone_hash);

-- Vendor/admin portals need the gift/group display fields. Gift tracking
-- tokens and buyer phone hashes are never granted to browser roles.
grant select (
  is_gift,
  recipient_name,
  recipient_phone,
  gift_message,
  loyalty_discount_naira,
  group_breakdown
) on public.orders to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Saved buyer landmarks (signed-in buyers only; guests use localStorage)
-- ---------------------------------------------------------------------------
create table if not exists public.zelo_saved_landmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null default 'Custom',
  address text not null,
  zone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.zelo_saved_landmarks enable row level security;

drop policy if exists "zelo_saved_landmarks_select_own" on public.zelo_saved_landmarks;
create policy "zelo_saved_landmarks_select_own"
  on public.zelo_saved_landmarks for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "zelo_saved_landmarks_insert_own" on public.zelo_saved_landmarks;
create policy "zelo_saved_landmarks_insert_own"
  on public.zelo_saved_landmarks for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "zelo_saved_landmarks_update_own" on public.zelo_saved_landmarks;
create policy "zelo_saved_landmarks_update_own"
  on public.zelo_saved_landmarks for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "zelo_saved_landmarks_delete_own" on public.zelo_saved_landmarks;
create policy "zelo_saved_landmarks_delete_own"
  on public.zelo_saved_landmarks for delete
  to authenticated
  using (user_id = auth.uid());

grant select, insert, update, delete on public.zelo_saved_landmarks to authenticated;

create unique index if not exists zelo_saved_landmarks_user_label_address_key
  on public.zelo_saved_landmarks (user_id, label, address);

-- ---------------------------------------------------------------------------
-- 3. Delivery credits (loyalty + referral)
-- ---------------------------------------------------------------------------
create table if not exists public.zelo_delivery_credits (
  id uuid primary key default gen_random_uuid(),
  buyer_email_hash text,
  buyer_phone_hash text,
  amount_naira integer not null check (amount_naira > 0),
  source text not null check (source in ('loyalty', 'referral')),
  source_key text not null,
  status text not null default 'available' check (status in ('available', 'used', 'expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  used_at timestamptz,
  used_order_code text,
  constraint zelo_delivery_credits_buyer_identity
    check (buyer_email_hash is not null or buyer_phone_hash is not null)
);

create unique index if not exists zelo_delivery_credits_source_key_key
  on public.zelo_delivery_credits (source_key);

create index if not exists zelo_delivery_credits_buyer_email_idx
  on public.zelo_delivery_credits (buyer_email_hash, status);

create index if not exists zelo_delivery_credits_buyer_phone_idx
  on public.zelo_delivery_credits (buyer_phone_hash, status);

alter table public.zelo_delivery_credits enable row level security;
revoke all on public.zelo_delivery_credits from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Referral codes (owner may be an email hash, phone hash, or both)
-- ---------------------------------------------------------------------------
create table if not exists public.zelo_referral_codes (
  code text primary key,
  owner_email_hash text,
  owner_phone_hash text,
  created_at timestamptz not null default now(),
  constraint zelo_referral_codes_owner_identity
    check (owner_email_hash is not null or owner_phone_hash is not null)
);

create index if not exists zelo_referral_codes_email_idx
  on public.zelo_referral_codes (owner_email_hash);

create index if not exists zelo_referral_codes_phone_idx
  on public.zelo_referral_codes (owner_phone_hash);

alter table public.zelo_referral_codes enable row level security;
revoke all on public.zelo_referral_codes from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Shareable group carts
-- ---------------------------------------------------------------------------
create table if not exists public.zelo_group_carts (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  vendor_id text not null,
  vendor_slug text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);

create index if not exists zelo_group_carts_expires_idx
  on public.zelo_group_carts (expires_at);

alter table public.zelo_group_carts enable row level security;
revoke all on public.zelo_group_carts from anon, authenticated;

create table if not exists public.zelo_group_cart_items (
  id uuid primary key default gen_random_uuid(),
  cart_id uuid not null references public.zelo_group_carts(id) on delete cascade,
  product_id text not null,
  product_name text not null,
  unit_price integer not null check (unit_price >= 0),
  qty integer not null check (qty > 0 and qty <= 50),
  added_by text not null default 'Guest',
  seller_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists zelo_group_cart_items_cart_idx
  on public.zelo_group_cart_items (cart_id);

alter table public.zelo_group_cart_items enable row level security;
revoke all on public.zelo_group_cart_items from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Verification
-- ---------------------------------------------------------------------------
-- select column_name, data_type
-- from information_schema.columns
-- where table_schema = 'public' and table_name = 'orders'
--   and column_name in ('is_gift','recipient_name','recipient_phone','gift_message','gift_track_token','buyer_phone_hash','referred_by_code','loyalty_discount_naira','group_breakdown');
--
-- select tablename from pg_tables
-- where schemaname = 'public'
--   and tablename in ('zelo_saved_landmarks','zelo_delivery_credits','zelo_referral_codes','zelo_group_carts','zelo_group_cart_items')
-- order by tablename;
