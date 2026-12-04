# Zelo System Overview, Architecture, and End-to-End Delivery Model

**Audience:** CTO, engineering, operations  
**Status:** As-built description plus recommended target design  
**Codebase:** `/public/zeloo`  
**Live buyer app:** `https://zeloo.zellong.workers.dev`  
**Live API:** `https://zelo-api.zellong.workers.dev`  
**Snapshot:** commit `9d2a570`, 4 December 2026

> This document describes the system as it exists today and then describes how the delivery service should work as Zelo grows. Read the "As-built" sections as facts about the current code. Read the "Target" sections as recommended design, not current behaviour.

---

## 1. Executive Summary

Zelo is a hyperlocal commerce marketplace built for Ado-Ekiti. It lets local kitchens, pharmacies, and stores publish a storefront and menu, lets buyers order and pay online, and lets Zelo coordinate a third-party dispatch rider to complete delivery.

The system has three user-facing portals:

| Portal | User | Main jobs |
|---|---|---|
| Buyer marketplace | Anyone | Browse vendors and products, build a one-vendor cart, pay with Paystack, track an order, show a delivery code to the rider |
| Vendor Studio | Store owner | Sign up, create a storefront, add payout details, publish products, view orders and earnings, set open/closed and working hours, update fulfilment, add rider details, verify delivery |
| Admin Console | Zelo operator | View all orders, vendors, listings, earnings and pending payouts, pause/activate stores, coordinate vendor and rider handoff over WhatsApp, verify delivery |

The technical stack is intentionally small:

| Layer | Technology | Role |
|---|---|---|
| Frontend | Plain HTML, CSS, and JavaScript | Three portals, no framework, no build step for source files |
| Frontend hosting | Cloudflare Worker `zeloo` | Serves an embedded static bundle |
| API and privileged logic | Cloudflare Worker `zelo-api` | Payment verification, quotes, checkout, tracking, delivery verification, subaccounts, PII cron |
| Database, auth, storage | Supabase | Postgres, Auth, PostgREST, Storage |
| Payments | Paystack Inline and Paystack API | Card/bank payment collection, transaction verification, subaccounts |
| CI/CD | GitHub Actions | Deploys both Cloudflare Workers on every push to `main` |

The most important architectural invariant is:

> **Money and order creation are server-authoritative. The browser is untrusted. The Worker computes prices from the database, verifies the Paystack transaction, and creates the order with the Supabase service role.**

That invariant is now true for checkout after the recent hardening. It was not true in the original MVP, where the browser supplied totals and called the order-creation RPC directly.

The biggest remaining gaps are operational and financial, not cosmetic:

1. **Phase 2 is applied.** Vendors can no longer update sensitive order columns, select `delivery_code`, or mark an order delivered without code verification. The Worker and database now enforce the hardened path.
2. Paystack payment is still initialised in the browser, so a payment can succeed and then fail to create an order if the callback is lost.
3. There is no Paystack webhook, so Paystack is not yet the durable source of truth for "paid".
4. Vendor payout splits are configured but not actually used on transactions. Settlement is manual.
5. The delivery code path now generates six digits and stores a SHA-256 hash for new orders. Legacy four-digit plaintext orders remain accepted until verified once, when the Worker rewrites them as a hash.
6. Vendor onboarding now starts stores inactive and requires admin activation after payout setup, but there is still no identity/bank-account ownership verification.
7. Two active stores in the current test dataset still have null Paystack subaccounts. They are accepted as test data for now; before launch they must be paused or given payout accounts.
8. The delivery service is coordinated manually over WhatsApp. There is no rider app, rider pool, assignment table, or automated rider payout.
9. Vendor open/closed and working hours require `20261206_vendor_availability.sql`. Until it is applied, the Worker keeps the old always-open checkout behaviour and the vendor form cannot save availability fields.

---

## 2. Product Model and Actors

### 2.1 Actors

| Actor | Authenticated? | Interface | Responsibility |
|---|---|---|---|
| Buyer | No buyer account today | `index.html` | Browse, cart, checkout, pay, track, give code to rider |
| Vendor | Yes, Supabase Auth | `vendor.html` | Storefront, menu, payout setup, earnings, availability and working hours, fulfilment, rider details, delivery verification |
| Zelo admin | Yes, Supabase Auth plus `admin_users` membership | `admin.html` | Dispatch coordination, store activation, vendor earnings/listings overview, global order view, delivery verification |
| Third-party rider | No Zelo account today | WhatsApp / phone | Pick up from vendor, deliver to buyer, collect the buyer's code |
| Paystack | External service | API and Inline popup | Collect money, verify transactions, hold subaccounts |
| Supabase | Backend platform | Auth, REST, RPC, Storage | Persist data, enforce RLS, run SQL functions |
| Cloudflare Worker | Edge service | `zelo-api` | Privileged operations and secrets |
| Hourly cron | Cloudflare scheduled event | `zelo-api` | Trigger PII redaction RPC |

### 2.2 Current delivery model

Zelo does **not** currently own a rider fleet. The operating model is:

1. Buyer pays Zelo online for items, delivery, and platform fee.
2. Vendor prepares the order.
3. Vendor marks the order ready.
4. Admin coordinates a third-party rider using a prefilled WhatsApp message.
5. Vendor or admin records free-text rider details on the order.
6. Rider picks up and delivers.
7. Buyer gives the six-digit delivery code.
8. Vendor or admin enters the code in the portal; the Worker verifies it and marks the order delivered.
9. Buyer PII is scheduled for redaction 24 hours after delivery.

This is a valid MVP model. It becomes fragile when order volume grows because dispatch state, rider identity, and proof of delivery live in free-text fields and WhatsApp chats rather than in structured records.

---

## 3. System Architecture

### 3.1 Component diagram

```text
                         +--------------------------------------+
                         |            Buyer browser             |
                         |  index.html + app.js + sessionStorage|
                         +------------------+-------------------+
                                            |
              +-----------------------------+-----------------------------+
              |                                                           |
              | Supabase JS (anon key)                                    | fetch /api/*
              v                                                           v
   +----------------------+                                  +----------------------+
   |      Supabase        |                                  |  Cloudflare Worker   |
   |  Auth / PostgREST    |<---------------------------------|      zelo-api        |
   |  Storage / RPCs      |   service role for privileged    |  worker.js           |
   +----------+-----------+   operations                     +----------+-----------+
              ^                                                           |
              |                                                           | Paystack API
              |                                                           v
              |                                                +----------------------+
              |                                                |       Paystack       |
              |                                                +----------------------+
              |
   +----------+-----------+          +----------------------+
   |  Vendor / Admin      |          |  Cloudflare Worker   |
   |  browser             |          |      zeloo           |
   |  vendor.html         |          |  static frontend     |
   |  admin.html          |          |  (embedded bundle)   |
   |  Supabase Auth       |          +----------------------+
   +----------------------+

   Cloudflare cron (hourly) --> zelo-api scheduled() --> Supabase RPC
                                                   redact_delivered_order_pii
```

### 3.2 Why there are two Workers

`zeloo` is not a traditional web server. `scripts/build-frontend.mjs` reads `index.html`, `vendor.html`, `admin.html`, `config.js`, `app.js`, `vendor.js`, and `admin.js`, base64-encodes them, and generates `frontend-worker.mjs`, a Worker that serves those exact bytes from memory. There is no filesystem at runtime and no server-side rendering.

`zelo-api` is the privileged edge API. It holds the Paystack secret and the Supabase service-role key. Those secrets must never reach the browser.

This split is simple and cheap. The trade-off is that the frontend bundle is generated, not hand-edited. `frontend-worker.mjs` is a build artifact; source changes belong in the HTML/JS files, then CI rebuilds and deploys.

### 3.3 Trust boundaries

| Boundary | What is trusted | What is not trusted |
|---|---|---|
| Browser | Nothing about money, totals, fees, statuses, or identity | Cart contents, displayed prices, references, delivery codes, POST bodies |
| Worker | Server-side price lookup, Paystack verification, service-role writes, secret storage | Client-supplied totals, vendor IDs, item quantities beyond validation, percentages |
| Supabase | RLS policies, RPC definitions, service-role access | Direct anon/authenticated writes unless RLS and grants explicitly allow them |
| Paystack | Transaction status and amount after server verification | Client callback claims, client-generated reference alone |

### 3.4 Trust flow for a buyer order

1. Browser reads public catalog rows directly from Supabase with the anon key. RLS allows public read of active vendors and in-stock products.
2. Browser keeps the cart in `sessionStorage`. The cart is not authoritative.
3. Browser asks `zelo-api` for a quote. The Worker uses the service role to read vendor and product rows and computes the total.
4. Browser pays the quoted total through Paystack Inline.
5. Browser sends the Paystack reference to `zelo-api`.
6. Worker recomputes the quote, verifies the transaction with Paystack, checks the reference has not been used, and creates the order through the `create_zelo_order` RPC with the service role.
7. Worker returns the order code and delivery code to the browser.
8. Buyer tracks with order code plus checkout email. The Worker hashes the email, calls the tracking RPC with the service role, and strips `delivery_code` from the response.

---

## 4. Codebase Map

| File | Type | What it does |
|---|---|---|
| `index.html` | Buyer UI | Marketplace, storefront view, cart sheet, checkout fields, tracking view, CSP, Supabase/Paystack script tags |
| `app.js` | Buyer logic | Catalog load, cart, cart rehydration, zone/tier selection, preflight quote, Paystack Inline, order submission, tracking render |
| `vendor.html` | Vendor UI | Signup/login, store and payout form, availability hours, product form, earnings summary, order list |
| `vendor.js` | Vendor logic | Auth, store save, availability save, Paystack subaccount call, product CRUD, earnings calculation, order load, rider info save, status update, delivery verification |
| `admin.html` | Admin UI | Login, stats, order list, vendor directory, earnings and pending payouts, store list |
| `admin.js` | Admin logic | Admin gate via `admin_users`, load orders/vendors/products, earnings and listing summaries, WhatsApp dispatch links, store toggle, delivery verification |
| `worker.js` | API Worker | CORS, auth, quote, checkout, tracking, delivery verification, subaccount creation, PII cron |
| `config.js` | Public config | Supabase URL and anon key, Paystack public key, Worker URL |
| `wrangler.toml` | Worker config | Worker name, entry point, compatibility date, hourly cron trigger |
| `scripts/build-frontend.mjs` | Build | Embeds the static frontend into `frontend-worker.mjs` |
| `scripts/smoke.sh` | Operations | Post-deploy smoke checks |
| `supabase/migrations/20261202_security_hardening_phase1.sql` | Database | Applied: unique Paystack reference index, privileged RPC revocation, tracking service-role grant |
| `supabase/migrations/20261203_security_hardening_phase2.sql` | Database | Applied: vendor order-update trigger, grant revokes, tracking service-role-only revoke |
| `supabase/migrations/20261204_manual_payouts.sql` | Database | Prepared: vendor/rider settlement columns, payout indexes, settlement trigger |
| `supabase/migrations/20261205_payout_tabs_vendor_accounts.sql` | Database | Prepared: payout tab columns and vendor payout account number |
| `supabase/migrations/20261205_security_hardening_phase2.sql` | Database | Prepared: rider whitelist fix, payout revert guard, payout batch ID |
| `supabase/migrations/20261206_vendor_availability.sql` | Database | Prepared: vendor open/closed switch, working hours, working days |
| `.github/workflows/deploy-worker.yml` | CI/CD | Deploys `zelo-api`, sets cron, builds and deploys `zeloo` |
| `frontend-worker.mjs` | Generated | Build output. Do not edit by hand. |
| `ZELO_SYSTEM_OVERVIEW.md` | Documentation | This document |

### 4.1 Runtime entry points

**Buyer:** `app.js` calls `bindControls()`, `renderPills()`, `syncCart()`, and `loadMarketplace()`. `loadMarketplace()` fetches vendors and products, then calls `rehydrateCart()`. `triggerPaystack()` is the main checkout controller.

**Vendor:** `vendor.js` calls `checkSession()` on load. `saveStore()` handles storefront, payout, open/closed, and working hours. `addProduct()` publishes menu items. `loadMyOrders()` renders orders and `renderVendorEarnings()` summarizes earned, pending, and paid amounts. `saveRider()` stores free-text rider info. `updateStatus()` updates fulfilment; selecting `delivered` routes through `/api/verify-delivery`.

**Admin:** `admin.js` calls `checkAdmin()` after a session check. `loadAll()` fetches orders, vendors, and products. `renderOrders()` builds the dispatch view and WhatsApp links. `renderStores()` shows each vendor's open/closed state, hours, earnings, pending payout, and listings. `verifyAndDeliver()` calls `/api/verify-delivery`. `toggleStore()` pauses or activates a vendor.

**Worker:** `export default { fetch, scheduled }`. `buildOrderQuote()` is the single pricing and availability function used by both `/api/quote` and `/api/checkout`. It rejects paused vendors and vendors outside their Lagos working hours. `verifyPaystackTransaction()` calls Paystack. `trackOrder()` calls the tracking RPC with service role first and anon as a fallback.

---

## 5. Data Model

The repo does not contain the original table-creation migrations. The fields below are the ones the application reads or writes. Treat this as the application-facing schema, and verify exact types, constraints, indexes, and defaults in Supabase.

### 5.1 Tables

#### `vendors`

A storefront. Called "store" in some UI copy.

| Field | Meaning |
|---|---|
| `id` | Vendor UUID |
| `owner_id` | Supabase Auth user ID of the vendor owner |
| `slug` | Buyer-facing URL slug, e.g. `nice-kitchen` |
| `name` | Store name |
| `handle` | Display handle, e.g. `@nicekitchen` |
| `bio` | Store description |
| `zone` | Vendor's base zone |
| `prep_time` | Displayed preparation estimate |
| `delivery_fee` | Vendor-set base delivery fee in Naira |
| `banner_url` | Public Storage URL |
| `payout_bank` | Bank label |
| `payout_acct_last4` | Last four digits only |
| `payout_acct_name` | Account name |
| `payout_acct_number` | Full payout account number, stored for admin manual transfers |
| `paystack_subaccount_code` | Paystack subaccount code, if created |
| `is_active` | Admin approval/suspension switch; inactive stores are hidden and cannot checkout |
| `is_accepting_orders` | Vendor's temporary open/closed switch |
| `opening_time`, `closing_time` | Vendor working hours in Africa/Lagos |
| `working_days` | Smallint array, 0 = Sunday through 6 = Saturday |
| `rating`, `promo`, `address`, `phone`, `whatsapp_phone` | Display/operations fields used by the UI where present |
| `created_at` | Creation timestamp |

#### `products`

A menu item belonging to one vendor.

| Field | Meaning |
|---|---|
| `id` | Product UUID |
| `vendor_id` | Owning vendor |
| `name` | Product name |
| `description` | Product description |
| `price` | Unit price in Naira |
| `category` | `Food`, `Pharmacy`, `Groceries`, or other |
| `image_url` | Public Storage URL |
| `in_stock` | Whether buyers can order it |
| `created_at` | Creation timestamp |

#### `orders`

A buyer order. The item list is a snapshot, not a live join to `products`.

| Field | Meaning |
|---|---|
| `id` | Order UUID |
| `order_code` | Buyer-facing code, e.g. `ZLO-482136` |
| `paystack_ref` | Paystack transaction reference |
| `vendor_id` | Vendor being ordered from |
| `status` | Legacy/global status used by admin filters and delivery completion |
| `dispatch_status` | Fulfilment status used by vendor, buyer tracking, and delivery |
| `items` | JSONB snapshot: product id, name, category, unit price, quantity, commission rate, commission amount |
| `items_summary` | Human-readable item summary, if populated |
| `subtotal` | Items total in Naira |
| `items_total` | Legacy alias used defensively by admin |
| `delivery_fee` | Delivery fee in Naira |
| `platform_fee` | Zelo platform fee in Naira |
| `total_amount` | Total charged in Naira |
| `vendor_commission` | Zelo commission in Naira, derived from item snapshot |
| `vendor_payable` | Amount owed to the vendor in Naira |
| `payout_status` | `pending` or `paid` for vendor settlement |
| `payout_date` | Vendor payout timestamp, if recorded |
| `payout_batch_id` | Batch identifier used when marking a vendor/rider payout paid |
| `rider_name`, `rider_phone` | Structured third-party rider details |
| `rider_payout_status` | `pending` or `paid` for rider settlement |
| `rider_payout_date` | Rider settlement timestamp, if recorded |
| `courier_name` | Courier label/tier and zone |
| `rider_info` | Free-text third-party rider details |
| `rider_note` | Buyer note for the rider |
| `delivery_zone` | Selected delivery zone |
| `delivery_area` | Legacy display alias |
| `delivery_address` | Exact street/hostel/landmark |
| `delivery_note` | Additional delivery note |
| `buyer_name` | Buyer name |
| `buyer_phone` | Buyer phone for rider |
| `buyer_email_hash` | SHA-256 of lowercased, trimmed checkout email |
| `delivery_code` | SHA-256 hash of the six-digit delivery code for new orders; legacy four-digit plaintext until verified once |
| `delivery_code_verified` | Whether the code has been verified |
| `delivered_at` | Timestamp set by `/api/verify-delivery` |
| `pii_redacted` | Whether buyer PII has been redacted |
| `delivery_fee_paid_on_delivery` | Always set to `false` by checkout; delivery is paid online |
| `created_at` | Creation timestamp |
| `updated_at` | If present, used by the phase-2 trigger exemption |

#### `admin_users`

The allow-list of admin accounts.

| Field | Meaning |
|---|---|
| `user_id` | Supabase Auth user ID of an admin |

### 5.2 Relationships

```text
auth.users 1---1 vendors (owner_id)
vendors    1---N products
vendors    1---N orders
admin_users N---1 auth.users
orders.items is a JSONB snapshot; it does not reference products by foreign key
```

There is no `stores` table. The UI uses "store" and "vendor" interchangeably; the database table is `vendors`.

### 5.3 Storage

Vendor images are uploaded to the public Supabase Storage bucket `zelo-images` under `{auth_user_id}/...`. The app stores the public URL in `vendors.banner_url` or `products.image_url`. There is no server-side MIME or size validation in the current upload path.

---

## 6. Money Model

All amounts in the application and database are in **Naira**. Paystack expects **kobo**, so the browser multiplies by 100 when opening Inline.

| Component | Formula / value | Source |
|---|---|---|
| Item subtotal | `sum(round(product.price) * quantity)` | Worker, from DB product rows |
| Vendor commission | 15% for food-like categories, otherwise 10% | `getVendorFeeRate()` in `worker.js` |
| Vendor payout | `subtotal - vendorCommission` | `buildOrderQuote()` |
| Base delivery fee | `vendor.delivery_fee`, or ₦1,000 if null/blank | `buildOrderQuote()` |
| Delivery tier add-on | Standard ₦0, Express ₦400, Bulk ₦700 | `TIER_ADD_NAIRA` |
| Courier label | Tier label plus delivery zone | `buildOrderQuote()` |
| Platform fee | ₦300 | Hard-coded constant |
| Buyer total | `subtotal + deliveryFee + platformFee` | `buildOrderQuote()` |
| Paystack amount | `total * 100` kobo, minimum ₦100 | Browser |

### 6.1 Important pricing inconsistency

`worker.js` defines a large `ZONE_FEES_NAIRA` table, but `buildOrderQuote()` never uses it. Delivery pricing currently comes from the vendor's `delivery_fee` plus the speed tier. The delivery zone affects the courier label and is stored on the order, but it does **not** change the price.

If the business intends zone-based pricing, this is a product and engineering gap. Right now there are two pricing models in the code: a dead zone-fee table and a live vendor-fee-plus-tier model. The CTO should decide which one is canonical.

### 6.2 Vendor and rider ledgers

`buildOrderQuote()` returns `vendorCommissionNaira` and `vendorPayoutNaira`. Checkout persists those values onto the order through the settlement columns (`vendor_commission`, `vendor_payable`), and the database trigger can derive them from the item snapshot if the Worker write is skipped.

The admin **Payouts & Ledger** tab groups delivered orders with `payout_status = pending` by vendor, and delivered orders with `rider_payout_status = pending` by rider phone/name. Marking a batch paid sets the status, payout date, and a shared `payout_batch_id`, then generates a WhatsApp receipt. Paid payouts cannot be reverted by the current database guard.

Settlement is still manual: Zelo holds the buyer payment and pays vendors/riders outside Paystack split. The vendor portal now shows total earned, pending payout, and paid-out amounts from the same order rows.

### 6.3 Paystack split status

`/api/create-subaccount` creates a Paystack subaccount and the vendor portal stores `paystack_subaccount_code`. But `/api/checkout` does not initialise the transaction, so it cannot pass a subaccount or split. The browser initialises Paystack Inline with only key, email, amount, currency, and reference.

Therefore:

- Subaccounts exist, but no transaction is split to them.
- Settlement is manual today.
- `percentage_charge` is client-supplied to `/api/create-subaccount` (0-50, default 10) and is not tied to the authenticated vendor's row. Any authenticated user can create a subaccount under the platform account.

This is one of the highest-value fixes for the business.

---

## 7. Checkout Flow As Built

### 7.1 Buyer flow

```mermaid
sequenceDiagram
    participant B as Buyer browser
    participant W as zelo-api Worker
    participant S as Supabase
    participant P as Paystack

    B->>B: Validate name, phone, email, address
    B->>W: POST /api/quote {vendorId, items, zone, tier}
    W->>S: Read vendor + products with service role
    S-->>W: Vendor and product rows
    W-->>B: Authoritative subtotal, fees, total
    B->>P: Paystack Inline, amount = quote total
    P-->>B: Success + reference
    B->>W: POST /api/checkout {reference, cart, buyer data}
    W->>S: Re-read vendor + products
    W->>P: Verify transaction by reference
    P-->>W: Status, amount, currency
    W->>S: Check paystack_ref unused
    W->>S: RPC create_zelo_order with service role
    S-->>W: Order created
    W-->>B: orderCode, deliveryCode, totals
    B->>B: Cache delivery code in sessionStorage
    B->>B: Clear cart, show confirmation and tracking
```

### 7.2 Cart lifecycle

- Cart key: `sessionStorage.zelo_bag`.
- One vendor per cart. Adding an item from a different vendor prompts the buyer to start a new bag.
- On marketplace load, `rehydrateCart()` removes rows whose product no longer exists, whose vendor is inactive, or whose product/vendor relationship changed. It refreshes name, price, vendor name, zone, and delivery fee from the live catalog.
- Rehydration runs on page load, not continuously. The preflight quote is the second line of defence immediately before payment.

### 7.3 Quote endpoint

`POST /api/quote` is public and rate-limited to 60 requests per minute per IP using the Cloudflare Cache API. It validates:

- `vendorId` is present.
- Cart items are an array of positive integer quantities, each 1-50.
- Vendor exists and `is_active` is not false.
- Vendor is accepting orders and the current Africa/Lagos time is inside their working hours.
- Every product exists, belongs to the vendor, and is `in_stock`.
- The number of distinct returned products equals the number requested.

It then computes the quote from database prices and returns `vendorId`, `vendorName`, `subtotal`, `deliveryFee`, `platformFee`, `totalAmount`, `courierName`, `vendorCommissionNaira`, and `vendorPayoutNaira`.

### 7.4 Checkout endpoint

`POST /api/checkout` is public but requires a valid Paystack reference. It:

1. Validates reference format and required buyer fields.
2. Re-parses the cart and recomputes the quote from the database.
3. Rejects inactive vendors, closed/outside-hours vendors, missing products, out-of-stock products, and vendor/product mismatches.
4. Verifies the Paystack transaction with the secret key: status must be `success`, currency `NGN`, and paid amount must be at least the expected total.
5. Rejects an already-used `paystack_ref` with HTTP 409.
6. Generates a `ZLO-######` order code and a six-digit delivery code, and hashes the delivery code before storage.
7. Hashes the buyer email with SHA-256.
8. Calls `create_zelo_order` with the service role.
9. Returns order code, delivery code, totals, courier label, vendor name, commission, and payout.

The order creation RPC is now callable only by the service role. Anon and authenticated callers cannot create orders or redact PII directly.

### 7.5 Test checkout

Test checkout is enabled only when `ENVIRONMENT=staging` **and** `PAYSTACK_SECRET_KEY` starts with `sk_test_` **and** the reference matches `PSK_TEST_<digits>`. The old `ALLOW_TEST_CHECKOUT` flag has been retired. Production must run with `ENVIRONMENT=production`; a test secret alone is not enough to enable the bypass.

### 7.6 Why a payment can still strand

The preflight quote reduces the chance of charging a buyer for an invalid cart, but it does not eliminate the race:

- A vendor can be paused or close for the day, a product can go out of stock, or a price can change between quote and checkout.
- The buyer is charged first; checkout revalidates second.
- If revalidation fails, the buyer has paid and no order is created. The frontend shows the Paystack reference and asks the buyer to contact support.

The correct long-term fix is to initialise the transaction on the server after creating a pending order, and to make the Paystack webhook the source of truth for payment success. That removes the browser from the critical path.

---

## 8. Tracking Flow

1. Buyer enters `order_code` and checkout email.
2. `POST /api/track` validates the code format and hashes the email.
3. `trackOrder()` calls the `track_zelo_order` RPC with the service-role key first, then the anon key as a fallback while phase 2 is being rolled out.
4. The Worker strips `delivery_code` from every returned row.
5. Buyer sees status, items, zone, courier, rider info, totals, and whether PII is redacted.
6. The buyer's own delivery code is shown only from the `sessionStorage.zelo_delivery_codes` cache created at checkout. It is not returned by tracking.

This is deliberately privacy-preserving, but it has two UX consequences:

- If the buyer clears storage or opens tracking on another device, the delivery code cannot be recovered from the tracking response.
- The buyer must keep the confirmation screen or session storage until delivery.

Operational implication: support needs a controlled way to reset or reveal a delivery code. The current admin UI does not display it.

### 8.1 Tracking weaknesses

- Order codes are six digits with a fixed prefix, so there are 900,000 possible values. This is better than four digits but still not high entropy.
- Email hashes are unsalted SHA-256. If the database leaks, common emails can be brute-forced.
- There is no explicit rate limit on `/api/track`.
- Order code uniqueness is not guaranteed by the observed application logic. A collision could return multiple rows; the UI uses the first.

None of these are immediate emergencies, but they should be addressed before scale.

---

## 9. Delivery Service: End to End

This section is the operating model. It first describes what the code does today, then describes the target model.

### 9.1 Actors and handoffs

| Step | Actor | Action | System of record |
|---|---|---|---|
| 1 | Vendor | Creates storefront and payout profile | `vendors` |
| 2 | Vendor | Publishes products | `products` |
| 3 | Buyer | Builds cart and checks out | Browser session plus Worker quote |
| 4 | Buyer | Pays | Paystack |
| 5 | Worker | Verifies payment and creates order | `orders` |
| 6 | Vendor | Prepares order and updates dispatch status | `orders.dispatch_status` |
| 7 | Admin | Assigns / contacts third-party rider | WhatsApp plus `orders.rider_info` |
| 8 | Rider | Picks up and delivers | Off-system |
| 9 | Buyer | Gives six-digit code | Browser / buyer |
| 10 | Vendor or Admin | Enters code; Worker verifies | `/api/verify-delivery`, `orders` |
| 11 | Worker cron | Redacts buyer PII after retention period | `orders`, `redact_delivered_order_pii` |
| 12 | Finance | Settles vendor and rider | Manual today |

### 9.2 Current order state model

There are two status fields, and they are not fully synchronised.

| Field | Values | Who writes it | Where it is used |
|---|---|---|---|
| `status` | `pending`, `paid`, `delivered` (observed) | Admin filters, `/api/verify-delivery` | Admin order filter and stats |
| `dispatch_status` | `paid`, `preparing`, `ready_for_rider`, `in_transit`, `delivered` | Vendor dropdown, `/api/verify-delivery` | Vendor card, buyer tracking labels, admin badge |

Observed behaviour:

- Order creation sets the initial state through `create_zelo_order`. The UI treats the initial state as `paid`.
- Vendor updates `dispatch_status` through the portal.
- Selecting `delivered` in the vendor portal prompts for the buyer's code and calls the Worker.
- The Worker sets both `status = delivered` and `dispatch_status = delivered`, plus `delivery_code_verified = true` and `delivered_at`.
- Admin filters by `status`, so an order that is `preparing` in `dispatch_status` may still filter as `paid` in admin.

This duplication is a design smell. The target model should have one canonical fulfilment state machine, with derived display labels.

### 9.3 Current delivery code lifecycle

1. Worker generates a random six-digit code at order creation.
2. Worker computes SHA-256 of the code and passes the hash as `p_delivery_code`; new orders store the hash in `orders.delivery_code`.
3. Code is returned to the browser once in the checkout response.
4. Browser caches it in `sessionStorage.zelo_delivery_codes`.
5. Buyer shows it to the rider on arrival.
6. Vendor or admin enters it at handoff. Six digits are expected; legacy four-digit orders are still accepted.
7. Worker checks the authenticated user is an admin or the vendor owner, rate-limits to 8 attempts per 10 minutes per user/order, hashes the input, compares it to the stored hash (or compares plaintext for legacy rows), and on success marks the order delivered and rewrites legacy plaintext as a hash.
8. Tracking never returns the code.

The six-digit hashing is implemented in the Worker, and phase 2 is applied: `delivery_code` accepts a 64-character hash and is hidden from authenticated browser clients. Legacy plaintext rows are still accepted by the Worker for compatibility and are upgraded to a hash on first successful verification.

The proof-of-delivery chain is indirect: the buyer gives the code to the rider, the rider relays it to the vendor/admin, and the vendor/admin types it in. Because the vendor is not at the drop-off, the code proves the buyer and rider met, not that the vendor witnessed the handoff. Admin verification is only as strong as the rider's honesty. A rider-side confirmation or buyer-side confirmation would close that gap.

### 9.4 Current PII lifecycle

- Buyer name, phone, address, and notes are stored on the order.
- Vendor and admin see them until redaction.
- The hourly Cloudflare cron calls `redact_delivered_order_pii`.
- The intent is to redact buyer PII 24 hours after `delivered_at`.
- `delivered_at` is set by `/api/verify-delivery`, not by a raw status update.

Risk: if an order is never marked delivered, `delivered_at` stays null and PII persists indefinitely. See §11.6 for the phase-2 guard that blocks the direct vendor `delivered` bypass. Even after that guard, redaction should be driven by a database retention rule, not only by vendor action.

### 9.5 Current dispatch mechanics

- Admin gets a "WhatsApp Vendor" link with order summary, store name, buyer area, and a request to confirm preparation.
- Admin gets a "WhatsApp Rider Dispatch" link with pickup store, drop-off area, courier label, and rider payout. The rider phone is empty, so WhatsApp opens the contact picker.
- Vendor can type free-text rider details into `rider_info`.
- Buyer tracking displays `rider_info` if present.
- There is no rider identity, phone, vehicle, assignment timestamp, acceptance, pickup timestamp, or delivery proof beyond the code.

### 9.6 Failure modes and recovery

| Failure | What the buyer sees | Current recovery |
|---|---|---|
| Payment succeeds, checkout response lost | Could see an error or nothing; charged | Support verifies Paystack reference, checks `orders.paystack_ref`; create order manually or refund |
| Payment succeeds, vendor goes inactive before checkout | "Payment received, but order could not be created" | Refund or manually create with vendor reinstated |
| Payment succeeds, item goes out of stock | Same | Refund or substitute with consent |
| Duplicate checkout retry | HTTP 409 "reference already used" | Support checks whether order exists; if yes, provide order code |
| Buyer loses delivery code | Tracking shows "share your code" with no code | Support must reset or reveal code; no admin UI today |
| Rider no-show | Vendor/admin coordination | Re-dispatch manually; no structured escalation |
| Vendor marks delivered without code | No code verification | Phase 2 trigger blocks `dispatch_status = delivered` unless `delivery_code_verified` is true. Until phase 2 is applied, the old bypass remains |
| Vendor never marks delivered | Order stuck; PII persists | Admin must follow up; cron cannot redact without `delivered_at` |
| Wrong code attempts | "Delivery code does not match" | Rate limit after 8 attempts; support/ admin intervention |

---

## 10. Target Delivery Model

The target model keeps the marketplace-coordinated third-party rider model for now, but makes the workflow structured, auditable, and financially reconciled.

### 10.1 Target order state machine

Use one canonical `fulfilment_status` (or make `dispatch_status` canonical and deprecate `status`):

| State | Meaning | Who can move it there |
|---|---|---|
| `pending_payment` | Order created, awaiting Paystack webhook | Worker |
| `paid` | Payment confirmed | Worker webhook / verify |
| `accepted` | Vendor has acknowledged the order | Vendor |
| `preparing` | Vendor is preparing | Vendor |
| `ready_for_pickup` | Food/items ready; waiting for rider | Vendor |
| `rider_assigned` | Rider allocated | Admin or dispatch system |
| `picked_up` / `in_transit` | Rider has the order | Rider/admin |
| `delivered` | Code verified and delivery complete | Worker only |
| `cancelled` | Cancelled before fulfilment | Buyer support/admin |
| `refunded` | Refund recorded | Admin/finance |
| `failed` | Payment or fulfilment failure | Worker/admin |

Allowed transitions should be enforced in the database or a single RPC, not by trusting the portal dropdown.

### 10.2 Target end-to-end sequence

```mermaid
sequenceDiagram
    participant B as Buyer
    participant A as zelo-api
    participant DB as Supabase
    participant P as Paystack
    participant V as Vendor
    participant R as Rider/Admin

    B->>A: POST /api/orders/init (cart + buyer data)
    A->>DB: Create pending order + idempotency key
    A->>P: Initialize transaction (amount, order ref, subaccount)
    P-->>A: authorization_url / access_code
    A-->>B: Payment link
    B->>P: Pay
    P->>A: Webhook charge.success
    A->>DB: Mark paid, record ledger, notify vendor
    V->>DB: Accept, prepare, mark ready
    R->>DB: Assign rider / mark picked up / in transit
    B->>R: Give delivery code at arrival
    R->>A: POST /api/verify-delivery (code)
    A->>DB: Verify hash, mark delivered, start retention clock
    A->>DB: Queue settlement records
    A->>DB: Cron redacts PII after retention
```

### 10.3 Delivery data model to add

For a manual MVP:

- `orders.rider_name`
- `orders.rider_phone`
- `orders.rider_vehicle`
- `orders.rider_assigned_at`
- `orders.picked_up_at`
- `orders.delivery_proof_url` (optional photo)
- `orders.delivery_code_hash`

For a real dispatch module:

| Table | Purpose |
|---|---|
| `riders` | Rider identity, phone, vehicle, active status, payout account |
| `delivery_assignments` | Order, rider, assigned by, assigned at, accepted at, picked up at, delivered at, status |
| `delivery_events` | Append-only event log for audit and support |
| `settlement_ledger` | Per-order vendor payable, rider payable, platform revenue, status |

### 10.4 Delivery code hardening

The Worker now generates six-digit codes and stores a SHA-256 hash for new orders. Legacy four-digit plaintext orders are accepted and upgraded to a hash the first time they are verified. The remaining work is database-side: apply the phase-2 migration, remove the legacy fallback once it is no longer needed, and keep the column hidden from authenticated browser clients.

Recommended:

1. Store only a hash of the delivery code, not the plaintext. (Implemented for new orders.)
2. Use at least six digits. (Implemented.)
3. Show the plaintext only once to the buyer at checkout, and cache it client-side. (Implemented.)
4. Never expose it through tracking, vendor order list, admin list, or logs. (Implemented in the read paths; column grant removal is in phase 2.)
5. Verify through a SECURITY DEFINER RPC or the Worker with service role. (Implemented through the Worker.)
6. Enforce attempt limits and lockout per order. (Implemented as a best-effort Cache API limit.)
7. Make `delivered` transitionable only by the verification path, never by a raw vendor update. (Implemented in the phase-2 trigger, pending application.)
8. Add column-level secrecy so a vendor cannot `select delivery_code` from their own order row. (Implemented in the phase-2 migration, pending application.)

Item 8 is important: the vendor portal currently selects a safe set of columns, but a malicious vendor can call PostgREST directly and request `delivery_code` unless column privileges or a view prevent it.

### 10.5 Proof of delivery

Minimum viable proof:

- Buyer-provided code.
- Server timestamp.
- Vendor or rider identity.
- Optional photo or GPS pin.

Target:

- Rider app or lightweight rider web page.
- Photo of handoff, optional.
- GPS coordinates at pickup and drop-off.
- Buyer confirmation, optional.
- Immutable delivery event log.

### 10.6 Settlement model

Target money flow:

| Recipient | Amount | Mechanism |
|---|---|---|
| Vendor | Subtotal minus Zelo commission | Paystack subaccount split or scheduled transfer plus ledger |
| Rider | Delivery fee | Rider subaccount, transfer, or cash policy |
| Zelo | Commission plus platform fee | Platform Paystack balance |
| Buyer refund | Per policy | Paystack refund plus ledger reversal |

The current code computes commission and payout but does not persist them. Add a `settlement_ledger` row at payment confirmation with:

- `order_id`
- `vendor_id`
- `rider_id` (nullable at first)
- `subtotal`
- `vendor_commission`
- `vendor_payable`
- `rider_payable`
- `platform_revenue`
- `status` (`pending`, `paid`, `failed`, `reversed`)
- `paystack_transfer_ref`

### 10.7 Notifications

Current notifications are manual WhatsApp links. Target:

- Vendor: new paid order, cancellation, reminder to accept.
- Buyer: order accepted, rider assigned, out for delivery, delivered.
- Rider: assignment with pickup and drop-off.
- Admin: stale orders, failed deliveries, refund requests.

Channels can start with WhatsApp deep links, then move to a provider such as Termii, Africa's Talking, or WhatsApp Business API.

---

## 11. Authentication and Authorization

### 11.1 Buyers

Buyers do not create accounts. Their identity for tracking is the order code plus the email hash stored on the order. This keeps onboarding friction low but means:

- No order history.
- No saved addresses.
- Delivery code recovery depends on the session or support.

### 11.2 Vendors

Vendors use Supabase Auth email/password. The `vendors.owner_id` links the auth user to the store. Vendors read their own products and orders and write their own storefront and menu, subject to RLS.

Vendor signup is open, but new stores start inactive and require admin approval after payout setup. RLS must still enforce that `owner_id = auth.uid()` on insert and that product writes belong to a vendor owned by the caller.

### 11.3 Admins

Admins use Supabase Auth and must have a row in `admin_users`. `admin.js` checks membership client-side before showing the dashboard, but the real security boundary is RLS plus the service-role checks in the Worker. The client-side gate is UX only.

### 11.4 Worker authentication

`/api/verify-payment`, `/api/create-subaccount`, and `/api/verify-delivery` require a Supabase bearer token. The Worker validates it against Supabase `/auth/v1/user`.

`/api/track`, `/api/quote`, and `/api/checkout` are public by design. `/api/checkout` is protected by the need for a valid Paystack reference.

### 11.5 Service role

The Worker uses the Supabase service-role key for:

- Vendor and product reads during quote and checkout.
- Order creation through `create_zelo_order`.
- Tracking through `track_zelo_order`.
- Delivery verification reads and updates.
- Admin membership checks.
- PII redaction cron.

The service role bypasses RLS. Every endpoint that uses it must enforce its own authorization and validation. The current privileged endpoints do.

### 11.6 RLS and database hardening

Current state, based on the live audit:

- RLS is enabled on `orders`, `products`, `vendors`, and `admin_users`.
- There is no `stores` table.
- Public read is allowed for the catalog.
- Vendor policies allow owners to manage their own store, products, and orders.
- Admin policies allow admins to read and update global data.
- The vendor order-update policy previously allowed a vendor to update any column on their own orders.

Phase 1 applied:

- Unique partial index on `orders.paystack_ref`.
- Revoked `create_zelo_order` and `redact_delivered_order_pii` from `public`, `anon`, and `authenticated`.
- Granted those RPCs to `service_role`.
- Granted `track_zelo_order` to `service_role`.

Phase 2 is prepared but **not applied as of this snapshot**:

- A `BEFORE UPDATE` trigger on `orders` that allows vendors to change only `dispatch_status` and `rider_info` (plus `updated_at`), while service role and admins keep full access.
- The order trigger now also rejects `dispatch_status = delivered` unless `delivery_code_verified` is already true. This closes the earlier "vendor marks delivered without a code" hole.
- A `BEFORE INSERT OR UPDATE` trigger on `vendors` that requires new stores to be inactive and prevents vendors from changing `is_active` themselves.
- Alters `orders.delivery_code` to `text`, drops legacy digit-only check constraints, adds a `NOT VALID` format constraint for 4-6 digits or a 64-char hash, and revokes authenticated `SELECT` on that column while re-granting the remaining columns.
- Revokes excess table grants from `anon` and `authenticated`.
- Revokes `track_zelo_order` from `public`, `anon`, and `authenticated`, leaving only `service_role`.

Phase 2 does not close:

- Admin/support code retrieval and reset. Admin is trusted, but there is no UI or audit trail for it.
- PII retention independent of `delivered_at`.
- The need to remove the legacy four-digit plaintext fallback once old orders are drained or upgraded.

> **Operational status:** phase 2 is a live P0 until it is applied. The Worker code is already hardened, but the database still permits the old vendor tampering path until the migration runs. Apply the migration before the next checkout test.

---

## 12. Security Posture

### 12.1 Strengths

- Paystack secret and Supabase service role are Worker-only.
- Checkout recomputes prices from database rows.
- Paystack transaction is verified server-side.
- Paystack reference uniqueness is enforced in the database.
- Privileged RPCs are service-role-only after phase 1.
- Tracking strips the delivery code.
- Delivery verification requires vendor ownership or admin membership.
- Delivery verification is rate-limited.
- Output is HTML-escaped across buyer, vendor, and admin render paths.
- CSP restricts scripts to self, jsDelivr, and Paystack; inline scripts are not allowed.
- CORS is allow-listed to the two Zelo origins.
- Admin gate is backed by RLS, with `admin_users` membership.
- Hourly PII redaction cron exists.

### 12.2 Risk register

| ID | Severity | Risk | Current state | Recommendation |
|---|---|---|---|---|
| R1 | P0 | Payment can succeed with no order | Browser initialises Paystack; callback can be lost | Server-side transaction init, pending order, webhook, idempotency |
| R2 | P0 | No automated vendor/rider settlement | Subaccount created but unused; commission not persisted | Persist ledger; attach subaccount/split; reconcile webhook |
| R3 | P0 until phase 2 is applied | Vendor can read or bypass delivery code | Worker hashes new codes and requires verification before delivered, but phase 2 is unapplied: vendors can still select and update order columns directly; legacy plaintext remains | Apply phase 2 immediately; then remove the legacy fallback and verify column secrecy |
| R4 | P1 | Delivery code legacy weakness | New orders: six digits, SHA-256 hash. Legacy orders: four-digit plaintext until verified once | Apply the migration, finish legacy migration, keep attempt limits |
| R5 | P1 | Tracking enumeration | Six-digit order code (900,000 values), unsalted email hash, 60/min per-IP track limit | Salt/pepper the email hash and consider longer order codes |
| R6 | P1 | PII may persist indefinitely | Redaction needs `delivered_at`; vendor can mark status without it | DB retention job independent of vendor action |
| R7 | P1 | Subaccount endpoint abuse | Any authenticated user can create subaccounts with client-chosen percentage | Scope to vendor, server-side percentage, audit log |
| R8 | P1 | No webhook / refund / reconciliation tooling | Manual support process | Paystack webhook + admin order tools + ledger |
| R9 | P2 | Image upload validation | Client-side upload with public bucket | Server-side MIME/size checks, bucket policy |
| R10 | P2 | Test keys in production config | Paystack public key is `pk_test_...` | Confirm live mode before launch |
| R11 | P2 | CI only runs unit tests | Worker unit tests run before deploy; no live smoke/RLS/auth tests in CI | Add post-deploy smoke and scheduled RLS checks |
| R12 | P2 | Rate limiting is per-colo best effort | Cache API | Add durable limiter or WAF rules for critical endpoints |
| R13 | P2 | Admin gate is client-side | RLS must enforce | Add automated RLS tests and review policies |
| R14 | Operational | Cloudflare API token exposure risk | Token must be treated as compromised if it has appeared outside the secret store | Rotate token, update GitHub environment secret, audit access |
| R15 | P0 commercial | CAC/Paystack Starter tier blocks the intended money model | No CAC means limited limits, no subaccounts/transfers in practice, and personal-account settlement | Register a CAC business name, upgrade Paystack to Business, separate settlement account, switch live keys |
| R16 | P1 launch | Public launch on `workers.dev` origins | CORS, CSP, config, smoke defaults, Supabase redirect URLs, and future webhook URL all depend on the current origins | Buy and wire a domain before launch; update all origin-dependent config in one deploy; purge cache |
| R17 | P1 | Proof of delivery is relayed through the rider | Buyer gives code to rider; vendor/admin enters it; vendor is not at drop-off | Add rider-side or buyer-side confirmation, optional photo/GPS, and an immutable delivery event log |
| R18 | P1 | Vendor identity and bank ownership are not verified | New stores start inactive and need admin approval with payout setup, but there is no KYC or bank-name match | Collect owner identity, phone, and bank-account name; compare before activation; cap early payout volume |
| R19 | P1 | Refunds and chargebacks are not designed | No refund endpoint, ledger reversal, or chargeback policy | Add refund RPC/endpoint, ledger reversal rows, negative vendor balance support, and a written chargeback policy |
| R20 | P1 | Admin and vendor accounts have no MFA | Email/password only | Require Supabase TOTP MFA for admins; strongly recommend for vendors |
| R21 | P1 launch | Legal and compliance pages are missing | No T&Cs, privacy notice, refund policy, or contact page | Publish all four, with NDPA-compliant privacy notice, before Paystack Business review |
| R22 | P2 | PII can leak through logs | Worker currently logs IDs/statuses, not request bodies, but this is not enforced | Add a logging rule/helper that strips buyer PII; never log request bodies |

### 12.3 Specific code-level cautions

- `verifyPaystackTransaction()` accepts any paid amount greater than or equal to the expected total. It does not require an exact match. Overpayment is allowed; underpayment is rejected.
- `randomOrderCode()` and `randomDeliveryCode()` now use six digits, but the modulo reduction still introduces slight bias.
- Delivery codes are hashed with the same unsalted SHA-256 helper used for emails. That is sufficient against casual database readers but not a substitute for a keyed hash if the database is fully compromised.
- `sha256Hex()` is unsalted. The email hash is pseudonymous, not strong privacy.
- `/api/track` now has a best-effort 60-requests-per-minute-per-IP limit, but order codes and the email hash still have limited entropy.
- `/api/checkout` has a best-effort 30-requests-per-minute-per-IP limit; `/api/quote` and `/api/track` have 60.
- `/api/create-subaccount` takes `percentageCharge` from the client.
- The Worker rate limiter uses the Cache API, which is per-data-centre and not globally consistent.
- The static frontend caches files for 300 seconds except `config.js`. A deploy may take up to five minutes to reach all buyers.
- `frontend-worker.mjs` is generated. Editing it directly will be overwritten by CI.

---

## 13. Commercial and Launch Prerequisites

The code can be technically ready and still not be commercially launchable. The items in this section sit outside `worker.js`, but they gate the delivery and settlement design.

### 13.1 CAC and Paystack account tier

The CTO assessment is correct that the business registration is a prerequisite, not a later polish item. Without a CAC registration, Paystack onboarding generally stays on a Starter-level account with lower limits and without the full subaccount/transfer feature set that the payout design depends on. The exact caps and feature availability should be checked against Paystack's current terms, but the architectural implication is clear:

- The vendor subaccount and split-payment design cannot be treated as production-ready until the Paystack account supports it.
- Manual bank transfers do not scale and leave no per-order audit trail.
- Settling buyer money, vendor money, and Zelo revenue into one personal account creates accounting, reconciliation, and legal risk.
- Storing buyer names, phones, and addresses brings NDPA 2023 obligations that a registered business is better positioned to satisfy.

Recommended commercial sequence:

1. Register a CAC business name. A business name registration is usually faster and cheaper than a Limited company, but it is not a separate legal entity: the owner is personally liable, it cannot issue shares, and it complicates future investment. Start with a business name to unblock Paystack, then plan to incorporate a Limited company before scale or investment.
2. Expect the business-name application to require a TIN, which is generally obtained through BVN/NIN verification. Start that early; it is a common bottleneck.
3. Upgrade Paystack to a Business account using the registered entity.
4. Use a dedicated business settlement account, not a personal account.
5. Publish the legal pages Paystack will ask for during Business review: terms of service, privacy notice, refund policy, and contact page.
6. Switch to live Paystack keys only after the business account, domain, webhook, and reconciliation flow are ready.
7. Until then, treat the product as test mode. Test checkout is now gated on `ENVIRONMENT=staging` **and** a `sk_test_` secret, not a standalone flag. Do not launch publicly.

Switching to live Paystack keys is a two-place change:

1. Update `PAYSTACK_SECRET_KEY` in the Worker.
2. Update `PAYSTACK_PUBLIC_KEY` in `config.js` from `pk_test_...` to `pk_live_...`.
3. Rebuild and redeploy the frontend bundle.

Missing step 2 or 3 leaves the browser opening Inline in test mode against a live secret, which produces confusing payment failures.

### 13.2 Domain and origin migration

The current public origins are:

- Frontend: `https://zeloo.zellong.workers.dev`
- API: `https://zelo-api.zellong.workers.dev`

Moving to a custom domain is not only branding. Several security and configuration points are hard-coded to the current origins:

| Item | File / system | What must change |
|---|---|---|
| CORS allow-list | `worker.js` -> `ALLOWED_ORIGINS` | Add the new frontend origin; remove old origins when no longer used |
| CSP | `index.html` -> `Content-Security-Policy` | `connect-src` must include the new API origin; `'self'` covers the new frontend |
| API URL | `config.js` -> `WORKER_URL` | Point at the new API subdomain |
| Smoke test defaults | `scripts/smoke.sh` | Reads `config.js`; update any explicit `ORIGIN`/`WORKER_URL` overrides |
| Supabase Auth redirect URLs | Supabase dashboard | Add the new frontend domain for confirmation and password-reset links |
| Paystack webhook URL | Paystack dashboard | Point at the new API domain once the webhook exists |
| Static cache | Cloudflare / frontend Worker | Static files are cached for 300 seconds; purge after cutover |

Recommended domain sequence:

1. Buy a domain and add it to Cloudflare. SSL is automatic on the free plan.
2. Attach the frontend Worker to the apex/www domain.
3. Attach the API Worker to a subdomain such as `api.yourdomain.com`.
4. Update `ALLOWED_ORIGINS`, CSP `connect-src`, `config.js`, smoke defaults, and Supabase redirect URLs in one deploy.
5. Purge the frontend cache and verify buyer, vendor, admin, quote, checkout, tracking, and CORS from the new origin.

A `.com` or `.com.ng` domain is sufficient. The important outcome is that buyers are not asked to enter card details on a `*.workers.dev` link.

### 13.3 Staging environment

"Staging" must mean the same code path as production on separate infrastructure, not a local flag. Minimum viable staging:

- A separate Cloudflare Worker, e.g. `zelo-api-staging`, deployed from `main` or a `staging` branch.
- A separate Supabase project, or at minimum a fully separate schema, with seeded demo vendors and products.
- Paystack test keys only, and `ENVIRONMENT=staging` set on the Worker.
- A staging frontend origin added to CORS and CSP; do not point the production frontend at the staging API.
- No real buyer PII; use generated names, phones, and emails.
- A smoke run plus at least one simulated checkout using `PSK_TEST_<digits>` before promoting.

The current test-checkout bypass is safe only under that combination. It is not a production switch.

### 13.4 Launch gate checklist

Do not publicly launch until all of these are true:

- [ ] CAC business name registered
- [ ] Paystack Business account approved
- [ ] Business settlement account in use
- [ ] Paystack live secret configured in the Worker **and** `PAYSTACK_PUBLIC_KEY` updated in `config.js`
- [ ] Worker `ENVIRONMENT=production`; test checkout cannot activate
- [ ] Phase-2 migration applied and verification queries pass
- [ ] Custom domain and API subdomain live
- [ ] CORS, CSP, `config.js`, smoke defaults, and Supabase redirect URLs updated
- [ ] Server-side Paystack initialisation and webhook implemented
- [ ] Webhook idempotency and replay protection verified
- [ ] Per-order money ledger persisted
- [ ] Vendor subaccount attached to transactions
- [ ] Delivery code hashed, six digits, and hidden from vendors
- [ ] Only the verification path can set `delivered`
- [ ] Vendor activation requires payout readiness and manual KYC review
- [ ] No active store has a null `paystack_subaccount_code` (phase-2 query 2f)
- [ ] MFA enforced for admin accounts
- [ ] Terms, privacy notice, refund policy, and contact page published
- [ ] Refund and chargeback procedure documented and testable
- [ ] PII retention job independent of vendor action
- [ ] Salted/peppered email hash (tracking rate limit is in place)
- [ ] Logging policy prevents buyer PII in Worker logs
- [ ] Admin order-detail/reconciliation page available
- [ ] Alerting for checkout failures, stuck orders, and cron failures
- [ ] Smoke test and at least one end-to-end paid test transaction on staging

## 14. Operations

### 14.1 Deployment

On push to `main`, GitHub Actions:

1. Checks out the repo.
2. Runs `node tests/worker.test.mjs`.
3. Checks for `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the `Cloudflare` environment.
4. Verifies the token.
5. Uploads `worker.js` as `zelo-api`.
6. Sets the hourly cron trigger.
7. Runs `scripts/build-frontend.mjs`.
8. Uploads the generated `frontend-worker.mjs` as `zeloo`.

The CI unit tests are fast and dependency-free. They do not exercise live Supabase, Paystack, RLS, or the browser; those still require staging smoke tests.

### 14.2 Important hosting note

A Cloudflare Workers Build attached to `zeloo` previously ran `wrangler deploy` on every push and overwrote the frontend with `worker.js`. That is why the frontend kept reverting. Auto-build and previews were disabled.

Do not re-enable a Workers Build for the `zeloo` static worker unless it is explicitly configured to deploy the generated frontend bundle. Otherwise it will overwrite the frontend again.

### 14.3 Worker secrets

Set with Wrangler or the Cloudflare dashboard:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `PAYSTACK_SECRET_KEY`
- `ENVIRONMENT` (`production` or `staging`; test checkout requires `staging` plus `sk_test_`)

`config.js` contains only public values:

- Supabase URL
- Supabase anon/publishable key
- Paystack public key
- Worker URL

Do not put secrets in `config.js`.

### 14.4 Database migrations

Apply in order in the Supabase SQL editor:

1. `20261202_security_hardening_phase1.sql` (already applied)
2. `20261203_security_hardening_phase2.sql` (**apply before deploying the hashed-code Worker**)

Why the order matters: the new Worker passes a 64-character SHA-256 hash as `p_delivery_code`, and phase 2 changes `orders.delivery_code` to `text`. The old four-digit column may reject the hash.

Before deploying, confirm the RPC signature too:

```sql
select p.oid::regprocedure, pg_get_function_arguments(p.oid)
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'create_zelo_order';
```

`p_delivery_code` must be `text` or `character varying`. If it is an integer, update the RPC definition first; otherwise the hash cannot be inserted.

After phase 2:

- `/api/track` still works because the Worker tries the service role first.
- The smoke test section 8 may warn because direct anon calls to `track_zelo_order` are now revoked. That is expected.
- Vendors can no longer update sensitive order columns or select `delivery_code` through PostgREST.
- Run one staging checkout through `PSK_TEST_<digits>` and verify the stored `delivery_code` is a 64-character hash before deploying to production.

### 14.5 Post-deploy smoke test

`./scripts/smoke.sh` checks:

1. Worker health
2. CORS allow-list
3. Removed `/api/redact-pii` route
4. Checkout validation
5. Protected route auth
6. Public catalog read
7. RLS denial on `orders` and `admin_users`
8. Tracking RPC behaviour (warns after phase 2)

It does not test the full payment flow. Payment testing must be done manually or with a staging Paystack account.

### 14.6 Monitoring

Current monitoring is limited:

- Worker `console.error` logs in Cloudflare.
- Supabase logs for database and auth.
- Paystack dashboard for transactions.

Recommended alerts:

- `/api/checkout` 5xx rate.
- Paystack verification failures.
- Orders with `paystack_ref` but no matching order row.
- Orders stuck in `paid` or `preparing` beyond SLA.
- Delivery code failures above threshold.
- Cron redaction failures.
- RLS anomalies.

### 14.7 Incident runbook: charged but no order

1. Get the Paystack reference from the buyer.
2. Verify the transaction in the Paystack dashboard or with the verify API. Confirm status, amount, currency, and customer.
3. Query `orders` by `paystack_ref` using the service role or SQL editor.
4. If no order exists:
   - Recover the buyer's cart details from support notes or the Paystack metadata if available.
   - Recreate the order deliberately through a controlled server-side path using the verified amount and current/locked prices.
   - Or refund through Paystack if the order cannot be fulfilled.
   - Never reuse the reference for a second order.
5. If an order exists:
   - Provide the order code to the buyer.
   - The delivery code is only in the buyer's session. If lost, reset it through a controlled admin procedure and communicate the new code.
6. Record the incident and reconcile the payment.

### 14.8 Key rotation

Rotate immediately if a secret is exposed:

- Cloudflare API token.
- Paystack secret key.
- Supabase service-role key.

Update the GitHub `Cloudflare` environment secret and the Worker secrets, then redeploy. Rotating the Supabase service role requires updating the Worker and any other server-side integration.

---

## 15. Recommended Roadmap

### P0: Before taking meaningful production volume

1. **Register the business and unlock the Paystack features.**
   - Register a CAC business name.
   - Upgrade Paystack to a Business account.
   - Use a dedicated business settlement account.
   - Switch to live keys only after the domain, webhook, and ledger are ready.

2. **Move to the custom domain before public launch.**
   - Buy a domain, attach it to Cloudflare, and split frontend and API by hostname.
   - Update `ALLOWED_ORIGINS`, CSP, `config.js`, smoke defaults, and Supabase redirect URLs.
   - Purge the frontend cache and retest all flows from the new origin.

3. **Move Paystack initialisation to the Worker.**
   - Create a pending order first.
   - Initialise the transaction with amount, reference, and subaccount.
   - Return the checkout URL to the browser.
   - Add a Paystack webhook that marks the order paid idempotently.
   - Use the webhook as the source of truth, not the browser callback.

4. **Persist the money ledger.**
   - Store vendor commission, vendor payable, rider payable, and platform revenue per order.
   - Attach the vendor subaccount to the transaction.
   - Add reconciliation and refund records.

5. **Finish the delivery-code hardening.**
   - Worker: six digits and hash at rest. (Done.)
   - Apply phase 2 for column secrecy and the verified-only `delivered` transition.
   - Add an admin reset/reveal procedure with audit logging.
   - Remove the legacy four-digit plaintext fallback after old orders are drained.

6. **Make PII retention independent of vendor action.**
   - Redact based on `delivered_at` or a separate delivery-complete event.
   - Add a database job and monitoring.

### P1: Operational maturity

7. Rider and assignment tables, even if dispatch remains manual.
8. Buyer/vendor/rider notifications.
9. Admin order detail page with reconciliation and refund actions.
10. Structured logs, alerts, and a daily reconciliation report.
11. Higher-entropy order codes and salted/peppered email hashes (tracking rate limit is done).
12. Automated RLS and authorization tests in CI.

### P2: Scale and polish

13. Rider app or third-party dispatch API integration.
14. Buyer accounts and order history.
15. Vendor analytics and payout statements.
16. Image validation and moderation.
17. Zone-based pricing, if that is the intended commercial model.
18. Multi-vendor cart, if the product requires it.

---

## 16. Decisions the CTO Should Make

1. **Rider model:** Does Zelo own riders, coordinate third-party riders, or integrate a dispatch API? This determines the data model and payout flow.
2. **Delivery pricing:** Is delivery priced by vendor base fee plus speed tier (current behaviour), by zone (dead table), or by distance? Pick one and remove the others.
3. **Commission and payout:** Is the vendor paid subtotal minus commission? Who keeps the delivery fee? How and when is the rider paid?
4. **Refund policy:** Who can issue refunds, under what conditions, and how is the ledger reversed?
5. **Delivery code recovery:** What is the support procedure if the buyer loses the code? What audit trail is required?
6. **PII retention:** Is 24 hours after delivery the correct policy? What is the legal/regulatory basis?
7. **Paystack mode:** Is the live secret configured, or is the system still on test keys? When is the live launch?
8. **Buyer accounts:** Is guest checkout permanent, or will buyers get accounts and order history?
9. **Multi-vendor carts:** Is a one-vendor cart acceptable long term?
10. **Service area:** Ado-Ekiti only for now, or multi-city? This affects zones, dispatch, and pricing.

---

## 17. Glossary

| Term | Meaning |
|---|---|
| Anon key | Supabase public key used by browsers; safe only with correct RLS |
| Service role | Supabase privileged key that bypasses RLS; Worker-only |
| RLS | Row Level Security in Postgres |
| RPC | Supabase/Postgres function called over REST |
| Quote | Server-computed price for a cart before payment |
| Preflight | The quote call made immediately before opening Paystack |
| Dispatch status | Fulfilment state shown to vendor and buyer |
| Delivery code | Four-digit code the buyer gives the rider at handoff |
| PII | Personally identifiable information: name, phone, address, notes |
| Subaccount | Paystack account used for marketplace splits |
| Webhook | Server-to-server event from Paystack, not yet implemented |
| Ledger | Per-order record of who is owed what |
| Colo | Cloudflare data centre; Cache API limits are per-colo |

---

## Appendix A: API Contracts

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/health` | None | Health check |
| POST | `/api/quote` | None | Validate cart and return authoritative totals |
| POST | `/api/checkout` | Paystack reference | Verify payment and create order |
| POST | `/api/track` | Order code + email | Return sanitized order status |
| POST | `/api/verify-delivery` | Supabase bearer | Verify code and mark delivered |
| POST | `/api/verify-payment` | Supabase bearer | Legacy standalone Paystack verification |
| POST | `/api/create-subaccount` | Supabase bearer | Create Paystack subaccount |

### `/api/quote` request

```json
{
  "vendorId": "uuid",
  "deliveryZone": "Ado Ekiti • Campus",
  "courierTier": "standard",
  "items": [{ "id": "product-uuid", "qty": 1 }]
}
```

### `/api/checkout` request

```json
{
  "reference": "ZLO-...",
  "vendorId": "uuid",
  "customerName": "Buyer",
  "customerPhone": "080...",
  "customerEmail": "buyer@example.com",
  "deliveryZone": "Ado Ekiti • Campus",
  "deliveryAddress": "Block B, Room 14",
  "riderNote": "Call at gate",
  "courierTier": "standard",
  "items": [{ "id": "product-uuid", "qty": 1 }]
}
```

### `/api/track` request

```json
{ "orderCode": "ZLO-482136", "email": "buyer@example.com" }
```

### `/api/verify-delivery` request

```json
{ "orderId": "order-uuid", "code": "482136" }
```

---

## Appendix B: Status and Field Mapping

| UI label | `dispatch_status` | Notes |
|---|---|---|
| Paid • Awaiting Vendor | `paid` | Initial state after order creation |
| Vendor Preparing Order | `preparing` | Vendor updates |
| Ready for 3rd-Party Rider | `ready_for_rider` | Vendor updates |
| 3rd-Party Rider In Transit | `in_transit` | Vendor updates after handoff |
| Delivered | `delivered` | Worker verification sets both status fields |

| Event | `status` | `dispatch_status` | `delivery_code_verified` | `delivered_at` |
|---|---|---|---|---|
| Order created | `paid` (assumed) | `paid` (assumed) | `false` | `null` |
| Vendor preparing | unchanged | `preparing` | `false` | `null` |
| Vendor ready | unchanged | `ready_for_rider` | `false` | `null` |
| Rider pickup | unchanged | `in_transit` | `false` | `null` |
| Code verified | `delivered` | `delivered` | `true` | timestamp |
| PII redaction | unchanged | unchanged | unchanged | unchanged; `pii_redacted = true` |

The initial values are set by `create_zelo_order`, whose body is not in this repo. Verify the exact defaults in Supabase.

---

## Appendix C: Configuration and Secrets

| Name | Where | Public? | Purpose |
|---|---|---|---|
| `SUPABASE_URL` | `config.js` and Worker secret | Public URL | Supabase project |
| `SUPABASE_ANON_KEY` | `config.js` and Worker secret | Public | Browser reads and Worker auth check |
| `SUPABASE_SERVICE_ROLE_KEY` | Worker secret only | Secret | Privileged database operations |
| `PAYSTACK_PUBLIC_KEY` | `config.js` | Public | Paystack Inline |
| `PAYSTACK_SECRET_KEY` | Worker secret only | Secret | Paystack verification, subaccounts |
| `WORKER_URL` | `config.js` | Public | API Worker base URL |
| `ENVIRONMENT` | Worker env | Non-secret | `production` or `staging`; test checkout only when `staging` **and** `sk_test_` secret |
| `PSK_TEST_<digits>` | Test order reference | Test-only | Simulated checkout reference; only accepted under staging + test key |
| `CLOUDFLARE_API_TOKEN` | GitHub environment `Cloudflare` | Secret | CI deploy |
| `CLOUDFLARE_ACCOUNT_ID` | GitHub environment `Cloudflare` | Secret | CI deploy |

---

## Appendix D: Quick Code Map

| Concern | File and function |
|---|---|
| Buyer cart and checkout | `app.js` -> `addItem()`, `triggerPaystack()`, `rehydrateCart()` |
| Buyer tracking render | `app.js` -> `lookupOrder()` |
| Server pricing | `worker.js` -> `buildOrderQuote()`, `parseCartItems()`, `normalizeCourierTier()` |
| Payment verification | `worker.js` -> `verifyPaystackTransaction()` |
| Quote endpoint | `worker.js` -> `/api/quote` |
| Checkout endpoint | `worker.js` -> `/api/checkout` |
| Tracking | `worker.js` -> `trackOrder()`, `/api/track` |
| Delivery verification | `worker.js` -> `/api/verify-delivery` |
| Subaccounts | `worker.js` -> `/api/create-subaccount` |
| PII cron | `worker.js` -> `scheduled()`, `runPiiRedaction()` |
| Vendor store and menu | `vendor.js` -> `saveStore()`, `addProduct()` |
| Vendor fulfilment | `vendor.js` -> `loadMyOrders()`, `saveRider()`, `updateStatus()` |
| Admin gate and dispatch | `admin.js` -> `checkAdmin()`, `loadAll()`, `renderOrders()` |
| Admin verification | `admin.js` -> `verifyAndDeliver()` |
| Static bundle | `scripts/build-frontend.mjs` |
| Deploy | `.github/workflows/deploy-worker.yml` |
| Smoke test | `scripts/smoke.sh` |

---

## Appendix E: Manual Verification Commands

Health:

```bash
curl -s https://zelo-api.zellong.workers.dev/api/health
```

Quote with a real active vendor/product (replace IDs):

```bash
curl -s -X POST https://zelo-api.zellong.workers.dev/api/quote \
  -H 'Content-Type: application/json' \
  -d '{
    "vendorId": "VENDOR_UUID",
    "deliveryZone": "Ado Ekiti • Campus",
    "courierTier": "standard",
    "items": [{ "id": "PRODUCT_UUID", "qty": 1 }]
  }'
```

Tracking:

```bash
curl -s -X POST https://zelo-api.zellong.workers.dev/api/track \
  -H 'Content-Type: application/json' \
  -d '{"orderCode":"ZLO-000000","email":"nobody@example.com"}'
```

Smoke:

```bash
./scripts/smoke.sh
```

Expected smoke result after phase 2 may include one warning for direct anon tracking. That is expected; the Worker path should still return 200.

---

## Appendix F: Current Live Verification Snapshot

On 3 December 2026, after commit `bb82eb5`:

- CI deploy run succeeded: API and frontend deployed.
- `/api/quote` returned 400 for a missing vendor.
- `/api/quote` returned 400 "Selected store is unavailable" for a fake vendor.
- `/api/quote` returned 200 for a real active vendor/product with an authoritative total.
- `/api/track` returned 200 with an empty list for a dummy lookup.
- Buyer, vendor, and admin HTML pages returned 200.
- Served `app.js` contained `/api/quote`, `rehydrateCart`, and the "You have not been charged" message.
- Smoke test: 11 passed, 0 failed, 1 warning (authenticated checks skipped because no access token was supplied).

This snapshot is evidence that the current deploy is live. It is not a substitute for a full paid checkout test with a vendor account and a Paystack test transaction.

Document snapshot: 3 December 2026. The live deployment above predates the latest local hardening changes (hashed delivery codes, six-digit codes, vendor activation gate, CI tests). At the time of writing, phase 2 is still unapplied.
