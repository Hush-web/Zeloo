-- Crash-safe Paystack checkout.
--
-- The buyer's cart and quote are frozen before the payment modal opens. If the
-- browser callback never returns, the signed Paystack webhook can still create
-- the order from the pending row. The buyer can then complete the same pending
-- checkout by reference and receive the delivery code.
--
-- This table contains buyer PII and a short-lived plaintext delivery code. It
-- is service-role only and rows are removed by the hourly Worker cleanup.

create table if not exists public.zelo_pending_checkouts (
  reference text primary key,
  vendor_id uuid not null references public.vendors(id) on delete cascade,
  amount_naira integer not null check (amount_naira >= 0),
  payload jsonb not null,
  status text not null default 'pending'
    check (status in ('pending', 'completed', 'failed', 'expired')),
  response jsonb,
  order_code text,
  paystack_transaction_id bigint,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '2 hours'),
  completed_at timestamptz
);

create index if not exists zelo_pending_checkouts_status_expires_idx
  on public.zelo_pending_checkouts (status, expires_at);

create index if not exists zelo_pending_checkouts_created_idx
  on public.zelo_pending_checkouts (created_at);

alter table public.zelo_pending_checkouts enable row level security;
revoke all on public.zelo_pending_checkouts from anon, authenticated;

-- Verification:
-- select column_name, data_type
-- from information_schema.columns
-- where table_schema = 'public'
--   and table_name = 'zelo_pending_checkouts'
-- order by ordinal_position;
