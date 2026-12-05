-- Zelo buyer note to seller
--
-- Run this in the Supabase SQL editor. It is idempotent and safe to re-run.
-- Adds an optional 200-character preparation/packaging note that buyers enter at
-- checkout and vendors see on their order cards.

alter table public.orders
  add column if not exists seller_note text;

alter table public.orders
  drop constraint if exists orders_seller_note_length;

alter table public.orders
  add constraint orders_seller_note_length
  check (seller_note is null or char_length(seller_note) <= 200);

grant select (seller_note) on public.orders to authenticated;

-- Verification:
-- select id, order_code, seller_note
-- from public.orders
-- where seller_note is not null
-- order by created_at desc
-- limit 5;
