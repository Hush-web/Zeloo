# Zelo Launch Roadmap

Last updated: 2026-12-06

This is the practical path from the current staging/test build to a public launch. Work through the phases in order. Do not skip Phase 1 and Phase 2 if real money is involved.

## Current Status Snapshot

Verified live:

- [x] Frontend deployed at `https://zeloo.zellong.workers.dev`
- [x] API deployed at `https://zelo-api.zellong.workers.dev`
- [x] `/api/health` returns `200`
- [x] `/api/vendors` and `/api/listings` return `200`
- [x] Latest buyer/vendor/admin UI is live
- [x] Vendor/admin sessions persist across refresh
- [x] Full payout account numbers display in admin with copy button
- [x] Custom delivery-code modal replaces native browser prompt
- [x] Buyer "Note to Seller" field exists on checkout
- [x] Seller notes display on vendor/admin order cards
- [x] Gift, loyalty/referral, reorder, saved-landmark, and group-cart features are live
- [x] `20261210_retention_gifting_features.sql` is applied
- [x] Signed Paystack webhook and crash-safe pending checkout are implemented in code

Still staging/test:

- [ ] `config.js` still uses `PAYSTACK_PUBLIC_KEY = pk_test_...`
- [ ] Worker Paystack secret mode must be confirmed
- [ ] `ENVIRONMENT=production` must be confirmed in the Worker
- [ ] Custom domain is not live
- [ ] Legal/compliance pages are missing
- [ ] Vendor KYC/bank-name verification is manual/not enforced
- [ ] Admin MFA is not enabled
- [ ] `20261211_pending_checkouts.sql` must be applied
- [ ] Paystack webhook URL must be registered in the Paystack dashboard
- [ ] `20261209_order_seller_note.sql` must be confirmed applied
- [ ] Existing vendors may still only have `payout_acct_last4`, not the full account number

## Phase 0: Immediate Database and Data Cleanup

Do this first. These are small tasks but they directly affect what users see.

- [ ] Apply any unapplied migrations in order in the Supabase SQL editor:
  - [ ] `20261202_security_hardening_phase1.sql`
  - [ ] `20261203_security_hardening_phase2.sql`
  - [ ] `20261204_manual_payouts.sql`
  - [ ] `20261205_payout_tabs_vendor_accounts.sql`
  - [ ] `20261205_security_hardening_phase2.sql`
  - [ ] `20261206_vendor_availability.sql`
  - [ ] `20261207_vendor_status_and_payout_privacy.sql`
  - [ ] `20261208_restore_vendor_rls_owner_grant.sql`
  - [ ] `20261209_order_seller_note.sql`
  - [ ] `20261210_retention_gifting_features.sql`
  - [ ] `20261211_pending_checkouts.sql`
- [ ] Verify `orders.seller_note` exists:

```sql
select column_name, data_type
from information_schema.columns
where table_schema = 'public'
  and table_name = 'orders'
  and column_name = 'seller_note';
```

- [ ] Verify vendor payout columns exist:

```sql
select column_name, data_type
from information_schema.columns
where table_schema = 'public'
  and table_name = 'vendors'
  and column_name in (
    'payout_bank',
    'payout_acct_name',
    'payout_acct_number',
    'payout_acct_last4'
  );
```

- [ ] Have every active vendor open Vendor Studio and re-save payout details. Old records may only have `payout_acct_last4`, which means admin shows `No account saved`.
- [ ] Confirm each active vendor has a real, correct bank name, account name, and 10-digit account number.
- [ ] Pause or remove test vendors that should not be public.
- [ ] Delete or archive test orders and test products that should not appear in reporting.
- [ ] Confirm no active store is accidentally left inactive after cleanup.

Done when: every active vendor has complete payout data, test data is removed, and seller notes can be saved on a new order.

## Phase 1: Production Configuration and Domain

The current `*.workers.dev` origins are acceptable for testing, not for a public card-payment launch.

### 1.1 Buy and wire the domain

- [ ] Buy a domain (`.com`, `.com.ng`, or equivalent).
- [ ] Add it to Cloudflare.
- [ ] Attach the frontend Worker to the apex/www domain.
- [ ] Attach the API Worker to `api.<your-domain>`.
- [ ] Confirm SSL works on both.

### 1.2 Update origin-dependent configuration

- [ ] Update `worker.js` `ALLOWED_ORIGINS` with the new frontend origin.
- [ ] Update `index.html` CSP `connect-src` with the new API origin.
- [ ] Update `vendor.html` CSP `connect-src` with the new API origin.
- [ ] Update `admin.html` CSP `connect-src` with the new API origin.
- [ ] Update `config.js` `WORKER_URL` to the new API origin.
- [ ] Update Supabase Auth redirect URLs with the new frontend domain.
- [ ] Update `scripts/smoke.sh` defaults if they are hard-coded.
- [ ] Purge the Cloudflare cache after cutover.

### 1.3 Worker production settings

Set these in Cloudflare for the API Worker:

- [ ] `SUPABASE_URL`
- [ ] `SUPABASE_ANON_KEY`
- [ ] `SUPABASE_SERVICE_ROLE_KEY`
- [ ] `PAYSTACK_SECRET_KEY` = live secret key
- [ ] `ENVIRONMENT=production`

Important:

- [ ] Do not put secrets in `config.js`.
- [ ] Confirm test checkout cannot activate in production. It requires `ENVIRONMENT=staging` plus `sk_test_` plus a `PSK_TEST_` reference.
- [ ] Do not re-enable a Cloudflare Workers Build for `zeloo`. It previously overwrote the frontend with the API Worker.

Done when: the site runs on the custom domain, CORS accepts only the new origin, CSP allows the new API, and production Worker settings are confirmed.

## Phase 2: Payments, Payouts, and Money Flow

This phase gates real-money launch.

### 2.1 Paystack business readiness

- [ ] Register a CAC business name.
- [ ] Obtain TIN if required.
- [ ] Upgrade Paystack to a Business account.
- [ ] Use a dedicated business settlement account, not a personal account.
- [ ] Complete Paystack Business review.
- [ ] Decide whether launch uses manual bank transfers or Paystack subaccounts/transfers.

### 2.2 Switch to live keys

- [ ] Update Worker `PAYSTACK_SECRET_KEY` from `sk_test_...` to `sk_live_...`.
- [ ] Update `config.js` `PAYSTACK_PUBLIC_KEY` from `pk_test_...` to `pk_live_...`.
- [ ] Rebuild the frontend:

```bash
node scripts/build-frontend.mjs
```

- [ ] Deploy both Workers.
- [ ] Confirm the browser opens Paystack in live mode.

### 2.3 Decide the launch payout model

If launching with manual payouts:

- [ ] Accept that admin must manually transfer vendor balances.
- [ ] Keep the admin Payouts & Ledger workflow as the source of truth.
- [ ] Require full account numbers for every active vendor.
- [ ] Document who pays vendors, how often, and how receipts are stored.

If launching with automated Paystack settlement:

- [ ] Complete Paystack Business/subaccount support.
- [ ] Attach vendor subaccounts to transactions.
- [ ] Persist a per-order money ledger.
- [ ] Add reconciliation and refund records.

### 2.4 Payment reliability

The checkout now creates a pending record before the Paystack modal opens, uses a server-generated reference and amount, and finalizes through a signed webhook or the browser callback. The webhook is the recovery path when the callback is lost.

Before meaningful volume:

- [x] Create a pending checkout before payment.
- [x] Add a signed Paystack webhook as the recovery source of truth.
- [x] Make webhook and callback finalization idempotent by reference.
- [ ] Register `https://zelo-api.zellong.workers.dev/api/paystack/webhook` in the Paystack dashboard.
- [ ] Apply `20261211_pending_checkouts.sql`.
- [ ] Initialize Paystack server-side from the Worker (the current modal still uses the public key + server reference).
- [ ] Add refund and chargeback procedures.
- [ ] Test a failed payment, abandoned payment, duplicate webhook, duplicate callback, and successful payment in test mode.

Done when: one live transaction completes end-to-end, the order is recorded once, the vendor payable is correct, and the admin can reconcile it.

## Phase 3: Trust, Safety, and Compliance

- [ ] Publish Terms of Service.
- [ ] Publish Privacy Notice, including NDPA-compliant handling of buyer names, phones, addresses, and order history.
- [ ] Publish Refund Policy.
- [ ] Publish Contact/Support page.
- [ ] Add vendor KYC review before activation:
  - [ ] Owner identity
  - [ ] Phone number
  - [ ] Bank account name matches vendor/business identity
  - [ ] Business address/store location
- [ ] Require Supabase TOTP MFA for admin accounts.
- [ ] Strongly recommend MFA for vendor accounts.
- [ ] Confirm buyer PII is redacted after delivery by the scheduled job.
- [ ] Confirm Worker logs do not contain buyer PII or request bodies.
- [ ] Document data retention and deletion requests.
- [ ] Document incident response for leaked credentials or payout errors.

Done when: legal pages are live, admin accounts have MFA, and vendor activation requires a documented review.

## Phase 4: Reliability and Operations

- [ ] Add monitoring for:
  - [ ] `/api/checkout` failures
  - [ ] Paystack verification failures
  - [ ] Stuck orders
  - [ ] Cron/PII redaction failures
  - [ ] Worker 5xx rate
- [ ] Add alert delivery to email/WhatsApp/Slack.
- [ ] Confirm Supabase backups and restore procedure.
- [ ] Add a daily or weekly reconciliation report:
  - [ ] Orders created
  - [ ] Payments verified
  - [ ] Vendor payables
  - [ ] Rider payables
  - [ ] Platform revenue
  - [ ] Payouts made
- [ ] Add a durable rate limiter or Cloudflare WAF rules for checkout and delivery verification.
- [ ] Add automated RLS/auth smoke checks after deploy.
- [ ] Create a staging Worker and staging Supabase project if possible.
- [ ] Run the full smoke test after every deploy:

```bash
bash scripts/smoke.sh
```

Optional authenticated smoke:

```bash
ACCESS_TOKEN=<supabase-access-token> bash scripts/smoke.sh
```

Done when: failures are visible quickly and money can be reconciled daily.

## Phase 5: Launch Day Checklist

### Go/No-Go

- [ ] CAC and Paystack Business are approved.
- [ ] Live Paystack keys are configured in both places.
- [ ] `ENVIRONMENT=production`.
- [ ] Custom domain and API subdomain are live.
- [ ] All migrations are applied.
- [ ] Every active vendor has complete payout details.
- [ ] Legal pages are published.
- [ ] Admin MFA is enabled.
- [ ] At least one real live transaction has succeeded end-to-end.
- [ ] Refund and payout procedures are written down.
- [ ] Monitoring and alerts are active.

### Deploy sequence

- [ ] Take a database backup/snapshot.
- [ ] Apply any final migrations.
- [ ] Deploy the API Worker.
- [ ] Build and deploy the frontend Worker.
- [ ] Purge frontend cache.
- [ ] Run smoke tests.
- [ ] Run one real low-value live order.
- [ ] Verify admin dashboard, vendor order card, seller note, delivery code, and payout ledger.
- [ ] Announce launch.

### Abort conditions

Stop and roll back if:

- [ ] Checkout succeeds but no order is recorded.
- [ ] A payment reference can create duplicate orders.
- [ ] Vendor payout amounts are wrong.
- [ ] Admin/vendor sessions fail after refresh.
- [ ] Buyer PII or payout account numbers are readable without authorization.
- [ ] The delivery-code flow can mark an order delivered without verification.

## Phase 6: First Week After Launch

- [ ] Monitor checkout failures and support messages hourly on day one.
- [ ] Reconcile every live order against Paystack daily.
- [ ] Confirm every vendor payout before marking it paid.
- [ ] Review delivery-code failures and order-status transitions.
- [ ] Review seller notes and vendor response times.
- [ ] Collect buyer and vendor feedback.
- [ ] Fix the top three operational problems before increasing volume.
- [ ] Freeze non-critical feature work until payment and payout flows are stable.

## Launch Definition of Done

Zelo is ready for public launch when all of these are true:

- [ ] Real buyers can pay with live Paystack keys.
- [ ] Every paid order creates exactly one order record.
- [ ] Buyers can track orders without exposing sensitive data.
- [ ] Vendors see orders, seller notes, and payout amounts correctly.
- [ ] Delivery can only be completed with a valid code.
- [ ] Admins can see full vendor payout details and mark payouts paid.
- [ ] No test keys, test vendors, or test orders remain in production.
- [ ] Legal, privacy, refund, and contact pages are live.
- [ ] Admin MFA is enabled.
- [ ] Monitoring, backups, and daily reconciliation are in place.
