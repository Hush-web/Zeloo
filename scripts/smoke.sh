#!/usr/bin/env bash
# Zelo post-deploy smoke test.
#
# Usage:
#   scripts/smoke.sh
#   WORKER_URL=https://... ORIGIN=https://... scripts/smoke.sh
#   ACCESS_TOKEN=<supabase-access-token> scripts/smoke.sh   # optional auth checks
#
# Exit code 0 = all checks passed, 1 = one or more checks failed.

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG="$ROOT/config.js"

extract_cfg() {
  [ -f "$CONFIG" ] || return 0
  sed -n "s/.*$1:[[:space:]]*\"\([^\"]*\)\".*/\1/p" "$CONFIG" | head -n 1
}

WORKER_URL="${WORKER_URL:-$(extract_cfg WORKER_URL)}"
SB_URL="${SB_URL:-$(extract_cfg SUPABASE_URL)}"
SB_ANON_KEY="${SB_ANON_KEY:-$(extract_cfg SUPABASE_ANON_KEY)}"
ORIGIN="${ORIGIN:-https://zeloo.zellong.workers.dev}"
BAD_ORIGIN="${BAD_ORIGIN:-https://evil.example}"

if [ -z "$WORKER_URL" ] || [ -z "$SB_URL" ] || [ -z "$SB_ANON_KEY" ]; then
  echo "Missing config. Set WORKER_URL, SB_URL, SB_ANON_KEY or fill config.js." >&2
  exit 1
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

PASS=0
FAIL=0
WARN=0

green() { printf '\033[32m%s\033[0m\n' "$*"; }
red()   { printf '\033[31m%s\033[0m\n' "$*"; }
yellow(){ printf '\033[33m%s\033[0m\n' "$*"; }
bold()  { printf '\033[1m%s\033[0m\n' "$*"; }

ok()   { green "  PASS  $1"; PASS=$((PASS + 1)); }
bad()  { red   "  FAIL  $1"; [ -n "${2:-}" ] && printf '        %s\n' "$2"; FAIL=$((FAIL + 1)); }
warn() { yellow "  WARN  $1"; [ -n "${2:-}" ] && printf '        %s\n' "$2"; WARN=$((WARN + 1)); }

# req METHOD URL [DATA] [EXTRA_HEADER...] -> sets HTTP_CODE, body in $TMP/body, headers in $TMP/headers
req() {
  local method="$1" url="$2" data="${3:-}"; shift 3 || true
  local args=(-s -o "$TMP/body" -D "$TMP/headers" -w '%{http_code}' --max-time 25 -X "$method")
  local h
  for h in "$@"; do args+=(-H "$h"); done
  if [ -n "$data" ]; then args+=(-H "Content-Type: application/json" -d "$data"); fi
  HTTP_CODE="$(curl "${args[@]}" "$url")"
}

header_has() { grep -qi "$1" "$TMP/headers"; }
body_has()   { grep -qi "$1" "$TMP/body"; }

bold "Zelo smoke test"
echo "  Worker : $WORKER_URL"
echo "  Origin : $ORIGIN"
echo "  Supabase: $SB_URL"
echo

# --- Worker: health ---------------------------------------------------------
bold "1. Worker /api/health"
req GET "$WORKER_URL/api/health" "" "Origin: $ORIGIN"
if [ "$HTTP_CODE" = "200" ] && body_has '"ok"'; then
  ok "health returns 200 {\"status\":\"ok\"}"
else
  body="$(cat "$TMP/body")"
  if printf '%s' "$body" | grep -qi 'Zelo Worker online'; then
    bad "worker is running an OLD version (stale deploy)" "$body"
  else
    bad "health failed (HTTP $HTTP_CODE)" "$body"
  fi
fi

# --- Worker: public marketplace ---------------------------------------------
bold "1b. Public marketplace endpoints"
req GET "$WORKER_URL/api/vendors" "" "Origin: $ORIGIN"
if [ "$HTTP_CODE" = "200" ] && body_has '^\['; then
  ok "/api/vendors returns a JSON array"
  if body_has '"latitude"' || body_has '"longitude"'; then
    bad "public vendors leaked exact vendor coordinates" "$(cat "$TMP/body")"
  else
    ok "public vendors do not expose exact vendor coordinates"
  fi
else
  bad "public vendors failed (HTTP $HTTP_CODE)" "$(cat "$TMP/body")"
fi

req GET "$WORKER_URL/api/listings" "" "Origin: $ORIGIN"
if [ "$HTTP_CODE" = "200" ] && body_has '^\['; then
  ok "/api/listings returns a JSON array"
else
  bad "public listings failed (HTTP $HTTP_CODE)" "$(cat "$TMP/body")"
fi

# --- Worker: CORS -----------------------------------------------------------
bold "2. CORS origin allow-listing"
req GET "$WORKER_URL/api/health" "" "Origin: $ORIGIN"
if header_has "access-control-allow-origin: $ORIGIN"; then
  ok "allowed origin is reflected"
else
  bad "allowed origin not reflected" "ACAO: $(grep -i '^access-control-allow-origin' "$TMP/headers" || echo '<none>')"
fi

req GET "$WORKER_URL/api/health" "" "Origin: $BAD_ORIGIN"
if header_has "access-control-allow-origin"; then
  acao="$(grep -i '^access-control-allow-origin' "$TMP/headers")"
  bad "disallowed origin received CORS header" "$acao"
else
  ok "disallowed origin gets no CORS header"
fi

# --- Worker: removed redaction route ---------------------------------------
bold "3. Removed /api/redact-pii route"
req POST "$WORKER_URL/api/redact-pii" "" "Origin: $ORIGIN"
if [ "$HTTP_CODE" = "404" ]; then
  ok "redaction route is gone (404)"
else
  bad "redaction route still reachable (HTTP $HTTP_CODE)" "$(cat "$TMP/body")"
fi

# --- Worker: server-authoritative checkout ---------------------------------
bold "4. /api/checkout validation"
req POST "$WORKER_URL/api/checkout" '{"reference":"BAD","vendorId":""}' "Origin: $ORIGIN"
if [ "$HTTP_CODE" = "400" ] && body_has 'Missing or invalid'; then
  ok "invalid checkout rejected (HTTP 400)"
else
  if body_has 'Zelo Worker online'; then
    bad "worker is stale: /api/checkout not deployed" "$(cat "$TMP/body")"
  else
    bad "unexpected checkout response (HTTP $HTTP_CODE)" "$(cat "$TMP/body")"
  fi
fi

# --- Worker: pending checkout + webhook ------------------------------------
bold "4b. Pending checkout and Paystack webhook"
req POST "$WORKER_URL/api/checkout/init" '{}' "Origin: $ORIGIN"
if [ "$HTTP_CODE" = "400" ] && body_has 'Missing or invalid'; then
  ok "checkout init rejects missing fields (HTTP 400)"
else
  bad "unexpected checkout init response (HTTP $HTTP_CODE)" "$(cat "$TMP/body")"
fi

req POST "$WORKER_URL/api/checkout/complete" '{"reference":"BAD"}' "Origin: $ORIGIN"
if [ "$HTTP_CODE" = "400" ] && body_has 'Invalid payment reference'; then
  ok "checkout complete rejects an invalid reference (HTTP 400)"
else
  bad "unexpected checkout complete response (HTTP $HTTP_CODE)" "$(cat "$TMP/body")"
fi

req POST "$WORKER_URL/api/paystack/webhook" '{}' "Origin: $ORIGIN"
if [ "$HTTP_CODE" = "401" ] && body_has 'Invalid webhook signature'; then
  ok "paystack webhook rejects an unsigned request (HTTP 401)"
else
  bad "paystack webhook is not signature-protected (HTTP $HTTP_CODE)" "$(cat "$TMP/body")"
fi

# --- Worker: protected routes ----------------------------------------------
bold "5. Protected routes require bearer token"
req POST "$WORKER_URL/api/verify-payment" '{"reference":"PSK_FAKE_999999","expectedAmountNaira":1000}' "Origin: $ORIGIN"
if [ "$HTTP_CODE" = "401" ] && body_has 'bearer'; then
  ok "verify-payment requires auth (401)"
else
  bad "verify-payment is not protected (HTTP $HTTP_CODE)" "$(cat "$TMP/body")"
fi

req POST "$WORKER_URL/api/create-subaccount" '{}' "Origin: $ORIGIN"
if [ "$HTTP_CODE" = "401" ] && body_has 'bearer'; then
  ok "create-subaccount requires auth (401)"
else
  bad "create-subaccount is not protected (HTTP $HTTP_CODE)" "$(cat "$TMP/body")"
fi

if [ -n "${ACCESS_TOKEN:-}" ]; then
  bold "5b. Authenticated route behaviour (ACCESS_TOKEN set)"
  req POST "$WORKER_URL/api/verify-payment" '{"reference":"PSK_FAKE_999999","expectedAmountNaira":1000}' "Origin: $ORIGIN" "Authorization: Bearer $ACCESS_TOKEN"
  if [ "$HTTP_CODE" = "400" ] && body_has '"verified":false'; then
    ok "bad reference rejected with a valid session"
  else
    bad "unexpected authenticated verify response (HTTP $HTTP_CODE)" "$(cat "$TMP/body")"
  fi

  req POST "$WORKER_URL/api/create-subaccount" '{}' "Origin: $ORIGIN" "Authorization: Bearer $ACCESS_TOKEN"
  if [ "$HTTP_CODE" = "400" ]; then
    ok "invalid subaccount fields rejected with a valid session"
  else
    bad "unexpected authenticated subaccount response (HTTP $HTTP_CODE)" "$(cat "$TMP/body")"
  fi
else
  warn "ACCESS_TOKEN not set; skipping authenticated route checks"
fi

# --- Supabase: public catalog ----------------------------------------------
bold "6. Supabase public catalog"
req GET "$SB_URL/rest/v1/vendors?select=id,name,slug,delivery_fee" "" \
  "apikey: $SB_ANON_KEY" "Authorization: Bearer $SB_ANON_KEY"
if [ "$HTTP_CODE" = "200" ] && body_has '^\['; then
  ok "public vendors readable"
else
  bad "vendors read failed (HTTP $HTTP_CODE)" "$(cat "$TMP/body")"
fi

req GET "$SB_URL/rest/v1/vendors?select=payout_acct_number&limit=1" "" \
  "apikey: $SB_ANON_KEY" "Authorization: Bearer $SB_ANON_KEY"
if [ "$HTTP_CODE" = "400" ] || [ "$HTTP_CODE" = "401" ] || [ "$HTTP_CODE" = "403" ]; then
  ok "payout account numbers are not readable by anon"
else
  bad "payout account numbers readable by anon key" "$(cat "$TMP/body")"
fi

# --- Supabase: RLS denies direct sensitive reads ---------------------------
bold "7. RLS checks (sensitive tables must not leak)"
req GET "$SB_URL/rest/v1/orders?select=id,order_code&limit=5" "" \
  "apikey: $SB_ANON_KEY" "Authorization: Bearer $SB_ANON_KEY"
if [ "$HTTP_CODE" = "401" ] || [ "$HTTP_CODE" = "403" ] || { [ "$HTTP_CODE" = "200" ] && { body_has '^\[\]$'; }; }; then
  ok "direct orders read is blocked/empty"
else
  bad "orders readable by anon key (RLS gap?)" "$(cat "$TMP/body")"
fi

req GET "$SB_URL/rest/v1/admin_users?select=user_id&limit=5" "" \
  "apikey: $SB_ANON_KEY" "Authorization: Bearer $SB_ANON_KEY"
if [ "$HTTP_CODE" = "401" ] || [ "$HTTP_CODE" = "403" ] || { [ "$HTTP_CODE" = "200" ] && { body_has '^\[\]$'; }; }; then
  ok "direct admin_users read is blocked/empty"
else
  bad "admin_users readable by anon key (RLS gap?)" "$(cat "$TMP/body")"
fi

req GET "$SB_URL/rest/v1/zelo_pending_checkouts?select=reference&limit=5" "" \
  "apikey: $SB_ANON_KEY" "Authorization: Bearer $SB_ANON_KEY"
if [ "$HTTP_CODE" = "404" ]; then
  warn "pending checkout table not found; apply 20261211_pending_checkouts.sql"
elif [ "$HTTP_CODE" = "401" ] || [ "$HTTP_CODE" = "403" ] || { [ "$HTTP_CODE" = "200" ] && { body_has '^\[\]$'; }; }; then
  ok "pending checkouts are not readable by anon"
else
  bad "pending checkouts readable by anon key (RLS gap?)" "$(cat "$TMP/body")"
fi

# --- Supabase: tracking RPC ------------------------------------------------
bold "8. track_zelo_order RPC"
req POST "$SB_URL/rest/v1/rpc/track_zelo_order" '{"p_order_code":"ZLO-0000","p_buyer_email_hash":"test"}' \
  "apikey: $SB_ANON_KEY" "Authorization: Bearer $SB_ANON_KEY"
if [ "$HTTP_CODE" = "200" ] && body_has '^\[\]$'; then
  ok "dummy lookup returns empty list"
elif { [ "$HTTP_CODE" = "401" ] || [ "$HTTP_CODE" = "403" ]; } && body_has 'permission denied'; then
  ok "tracking RPC is service-role only"
else
  warn "unexpected tracking response (HTTP $HTTP_CODE)" "$(cat "$TMP/body")"
fi

# --- Result ----------------------------------------------------------------
echo
bold "Result: $PASS passed, $FAIL failed, $WARN warnings"
[ "$FAIL" -eq 0 ] || exit 1
