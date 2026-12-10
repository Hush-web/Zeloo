const ALLOWED_ORIGINS = new Set([
  "https://zellong.workers.dev",
  "https://zeloo.zellong.workers.dev"
]);

const PLATFORM_FEE_NAIRA = 300;
const PAYSTACK_SUBACCOUNT_PERCENTAGE = 10;
const LOYALTY_DELIVERY_DISCOUNT_NAIRA = 400;
const REFERRAL_DELIVERY_DISCOUNT_NAIRA = 400;
const LOYALTY_ORDER_INTERVAL = 5;
const FOOD_CATEGORY_RE = /\b(food|meal|restaurant|kitchen|shawarma|snack|bakery)\b/i;
const DEFAULT_VENDOR_DELIVERY_FEE_NAIRA = 1000;
const DELIVERY_BASE_FEE_NAIRA = 650;
const DELIVERY_BASE_KM = 2;
const DELIVERY_PER_KM_NAIRA = 140;
const DELIVERY_ROAD_FACTOR = 1.35;
const DELIVERY_ROUNDING_NAIRA = 50;
const DEFAULT_MAX_DELIVERY_RADIUS_KM = 15;
const EARTH_RADIUS_KM = 6371.0088;

const TIER_ADD_NAIRA = { standard: 0, express: 400, bulk: 700 };
const TIER_LABELS = {
  standard: "Standard Bike Dispatch",
  express: "Express Rider",
  bulk: "Bulk / Heavy Parcel Rider"
};
const DELIVERY_CODE_HASH_RE = /^[0-9a-f]{64}$/;

const PUBLIC_VENDOR_COLUMNS = "id,name,handle,slug,bio,zone,prep_time,delivery_fee,banner_url,rating,promo,is_active,is_accepting_orders,opening_time,closing_time,working_days,created_at";
const GPS_VENDOR_COLUMNS = "latitude,longitude,max_delivery_radius_km";
const ADO_EKITI_LOCATIONS = [
  { key: "ajilosun", area: "Ajilosun", latitude: 7.6011142, longitude: 5.2209636, aliases: ["ajilosun", "ajilosun street"] },
  { key: "fajuyi", area: "Fajuyi", latitude: 7.615, longitude: 5.225, aliases: ["fajuyi", "fajuyi park", "fajuyi square"] },
  { key: "adebayo", area: "Adebayo", latitude: 7.618, longitude: 5.229, aliases: ["adebayo", "adebayo area"] },
  { key: "gra", area: "GRA", latitude: 7.6247553, longitude: 5.2062991, aliases: ["gra", "g r a", "government reserved area"] },
  { key: "okesa", area: "Okesa", latitude: 7.625, longitude: 5.224, aliases: ["okesa", "okesha"] },
  { key: "eksu", area: "EKSU", latitude: 7.6833, longitude: 5.2333, aliases: ["eksu", "ekiti state university", "eksu campus"] },
  { key: "iworoko", area: "Iworoko", latitude: 7.7167, longitude: 5.2333, aliases: ["iworoko", "iworoko ekiti", "satellite hostel", "iworoko road"] },
  { key: "fedpoly", area: "FedPoly", latitude: 7.5949779, longitude: 5.2965888, aliases: ["fedpoly", "fed poly", "federal polytechnic", "poly road", "polytechnic road"] },
  { key: "odo-ado", area: "Odo-Ado", latitude: 7.607, longitude: 5.22, aliases: ["odo ado", "odoado", "odo-ado"] },
  { key: "basiri", area: "Basiri", latitude: 7.616, longitude: 5.235, aliases: ["basiri"] },
  { key: "dalimore", area: "Dalimore", latitude: 7.623, longitude: 5.214, aliases: ["dalimore", "dallimore"] },
  { key: "similoluwa", area: "Similoluwa", latitude: 7.639, longitude: 5.213, aliases: ["similoluwa", "similoluwa estate"] },
  { key: "nova-road", area: "Nova Road", latitude: 7.626, longitude: 5.24, aliases: ["nova", "nova road"] },
  { key: "omisanjana", area: "Omisanjana", latitude: 7.6, longitude: 5.25, aliases: ["omisanjana", "omisanjana road"] },
  { key: "ureje", area: "Ureje", latitude: 7.605, longitude: 5.218, aliases: ["ureje"] },
  { key: "old-garage", area: "Old Garage", latitude: 7.617, longitude: 5.228, aliases: ["old garage", "old park"] },
  { key: "ilokun", area: "Ilokun", latitude: 7.65, longitude: 5.23, aliases: ["ilokun"] },
  { key: "awedele", area: "Awedele", latitude: 7.618, longitude: 5.245, aliases: ["awedele"] },
  { key: "ikere-road", area: "Ikere Road", latitude: 7.58, longitude: 5.24, aliases: ["ikere road", "ikere"] },
  { key: "housing-estate", area: "Housing Estate", latitude: 7.632, longitude: 5.228, aliases: ["housing estate", "housing"] },
  { key: "oke-ila", area: "Oke-Ila", latitude: 7.616, longitude: 5.245, aliases: ["oke ila", "oke-ila"] },
  { key: "abuad", area: "ABUAD", latitude: 7.605102, longitude: 5.3066909, aliases: ["abuad", "afe babalola", "afe babalola university"] },
  { key: "ajebamidele", area: "Ajebamidele", latitude: 7.61, longitude: 5.235, aliases: ["ajebamidele"] },
  { key: "campus", area: "Ado-Ekiti Central", latitude: 7.6211, longitude: 5.2214, aliases: ["campus", "ado ekiti campus", "ado-ekiti campus"] }
];
const PUBLIC_PRODUCT_COLUMNS = "id,vendor_id,name,description,price,category,image_url,in_stock,created_at";
const ADMIN_ORDER_BASE_COLUMNS = "id,vendor_id,order_code,dispatch_status,items,delivery_zone,courier_name,subtotal,total_amount,delivery_fee,buyer_name,buyer_phone,delivery_address,delivery_note,rider_info,pii_redacted,delivery_code_verified,created_at";
const ADMIN_ORDER_SETTLEMENT_COLUMNS = "vendor_commission,vendor_payable,payout_status,payout_date,rider_name,rider_phone,rider_payout_status,rider_payout_date";
const VENDOR_ORDER_BASE_COLUMNS = "id,order_code,vendor_id,dispatch_status,items,subtotal,total_amount,delivery_fee,courier_name,rider_info,delivery_code_verified,buyer_name,buyer_phone,delivery_zone,delivery_address,delivery_note,pii_redacted,created_at";
const VENDOR_ORDER_SETTLEMENT_COLUMNS = "vendor_commission,vendor_payable,payout_status,payout_date,rider_name,rider_phone";
const ORDER_NOTE_COLUMNS = "seller_note";
const RETENTION_ORDER_COLUMNS = "is_gift,recipient_name,recipient_phone,gift_message,loyalty_discount_naira,group_breakdown";

function getVendorFeeRate(category) {
  const c = String(category || "").trim().toLowerCase();
  if (c === "food" || c.includes("food") || c.includes("meal") || c.includes("shawarma") || c.includes("restaurant")) {
    return 0.15;
  }
  return 0.10;
}

function getCorsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin"
  };
  if (ALLOWED_ORIGINS.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function jsonResponse(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...getCorsHeaders(request)
    }
  });
}

async function requireAuthUser(request, env) {
  const authHeader = request.headers.get("Authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { ok: false, status: 401, error: "Missing bearer token" };
  }

  const token = match[1].trim();
  const apiKey = env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!env.SUPABASE_URL || !apiKey) {
    console.error("Missing Supabase configuration in Worker env");
    return { ok: false, status: 500, error: "Authentication service misconfigured" };
  }

  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: apiKey,
      Authorization: `Bearer ${token}`
    }
  });

  if (!res.ok) {
    return { ok: false, status: 401, error: "Invalid or expired session token" };
  }

  const user = await res.json();
  if (!user?.id) {
    return { ok: false, status: 401, error: "Invalid user session" };
  }

  return { ok: true, user };
}

function serviceHeaders(env) {
  return {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    "Content-Type": "application/json"
  };
}

function keyHeaders(key) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json"
  };
}

function normalizeOrderPayout(order) {
  const payoutStatus = order?.payout_status || "pending";
  const riderPayoutStatus = order?.rider_payout_status || "pending";
  const payable = Number(order?.vendor_payable ?? 0);
  const pending = Number(order?.pending_payout ?? (payoutStatus === "paid" ? 0 : payable));
  const paid = Number(order?.paid_out ?? (payoutStatus === "paid" ? payable : 0));
  return {
    ...order,
    payout_status: payoutStatus,
    rider_payout_status: riderPayoutStatus,
    vendor_payable: Number.isFinite(payable) ? payable : 0,
    pending_payout: Number.isFinite(pending) ? pending : 0,
    paid_out: Number.isFinite(paid) ? paid : 0
  };
}

async function fetchPublicVendors(env, buyerCoordinates = null) {
  const haveBuyer = buyerCoordinates &&
    Number.isFinite(Number(buyerCoordinates.latitude)) &&
    Number.isFinite(Number(buyerCoordinates.longitude));
  const selects = haveBuyer
    ? [`${PUBLIC_VENDOR_COLUMNS},${GPS_VENDOR_COLUMNS}`, PUBLIC_VENDOR_COLUMNS]
    : [PUBLIC_VENDOR_COLUMNS];
  let res = null;
  let selectedGps = false;
  for (const select of selects) {
    res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/vendors?select=${select}&is_active=eq.true&order=created_at.desc`,
      { headers: serviceHeaders(env) }
    );
    if (res.ok) {
      selectedGps = select.includes("latitude");
      break;
    }
  }
  if (!res?.ok) {
    console.warn("public vendors query failed:", res?.status);
    return null;
  }
  const rows = await res.json().catch(() => null);
  if (!Array.isArray(rows)) return null;
  const withoutGps = (row) => {
    if (!row || typeof row !== "object") return row;
    const { latitude, longitude, max_delivery_radius_km, ...safeRow } = row;
    return safeRow;
  };
  if (!haveBuyer || !selectedGps) return rows.map(withoutGps);
  const latitude = Number(buyerCoordinates.latitude);
  const longitude = Number(buyerCoordinates.longitude);
  return rows.map((row) => {
    const {
      latitude: vendorLatitude,
      longitude: vendorLongitude,
      max_delivery_radius_km,
      ...safeRow
    } = row || {};
    const vendor = { ...row, latitude: vendorLatitude, longitude: vendorLongitude, max_delivery_radius_km };
    const pricing = calculateDeliveryPricing({
      vendor,
      vendorBaseFeeNaira: getVendorBaseFeeNaira(vendor),
      courierTier: "standard",
      deliveryLatitude: latitude,
      deliveryLongitude: longitude
    });
    if (!pricing.ok) {
      return {
        ...safeRow,
        estimatedDeliveryFee: null,
        estimatedDistanceKm: null,
        estimatedRoadDistanceKm: null,
        estimatedDeliveryAvailable: false,
        deliveryEstimateSource: "outside_radius"
      };
    }
    if (pricing.source !== "gps") return safeRow;
    return {
      ...safeRow,
      estimatedDeliveryFee: pricing.deliveryFee,
      estimatedDistanceKm: pricing.distanceKm,
      estimatedRoadDistanceKm: pricing.roadDistanceKm,
      estimatedDeliveryAvailable: true,
      deliveryEstimateSource: "gps"
    };
  });
}

async function fetchPublicListings(env) {
  const [vendors, productsRes] = await Promise.all([
    fetchPublicVendors(env),
    fetch(
      `${env.SUPABASE_URL}/rest/v1/products?select=${PUBLIC_PRODUCT_COLUMNS}&in_stock=eq.true&order=created_at.desc`,
      { headers: serviceHeaders(env) }
    )
  ]);

  if (!vendors || !productsRes.ok) {
    console.warn("public listings query failed:", productsRes.status);
    return null;
  }

  const products = await productsRes.json().catch(() => null);
  if (!Array.isArray(products)) return null;

  const vendorById = Object.fromEntries(vendors.map(vendor => [String(vendor.id), vendor]));
  return products
    .filter(product => product.in_stock !== false && vendorById[String(product.vendor_id)])
    .map(product => ({ ...product, vendors: vendorById[String(product.vendor_id)] }));
}

async function fetchOrdersSnapshot(env, baseColumns, settlementColumns, filter = "") {
  const attempts = [
    { columns: `${baseColumns},${settlementColumns},${ORDER_NOTE_COLUMNS},${RETENTION_ORDER_COLUMNS}`, settlementReady: true },
    { columns: `${baseColumns},${settlementColumns},${RETENTION_ORDER_COLUMNS}`, settlementReady: true },
    { columns: `${baseColumns},${ORDER_NOTE_COLUMNS},${RETENTION_ORDER_COLUMNS}`, settlementReady: false },
    { columns: `${baseColumns},${RETENTION_ORDER_COLUMNS}`, settlementReady: false },
    { columns: `${baseColumns},${settlementColumns},${ORDER_NOTE_COLUMNS}`, settlementReady: true },
    { columns: `${baseColumns},${settlementColumns}`, settlementReady: true },
    { columns: `${baseColumns},${ORDER_NOTE_COLUMNS}`, settlementReady: false },
    { columns: baseColumns, settlementReady: false }
  ];
  let lastStatus = 0;

  for (const attempt of attempts) {
    const query = `${env.SUPABASE_URL}/rest/v1/orders?select=${attempt.columns}${filter ? `&${filter}` : ""}&order=created_at.desc`;
    const res = await fetch(query, { headers: serviceHeaders(env) });
    if (res.ok) {
      const rows = await res.json().catch(() => null);
      return {
        orders: Array.isArray(rows) ? rows.map(normalizeOrderPayout) : null,
        settlementReady: attempt.settlementReady
      };
    }
    lastStatus = res.status;
  }

  console.warn("order snapshot columns unavailable, using base columns:", lastStatus);
  return { orders: null, settlementReady: false };
}

async function fetchAdminOrdersSnapshot(env) {
  return fetchOrdersSnapshot(env, ADMIN_ORDER_BASE_COLUMNS, ADMIN_ORDER_SETTLEMENT_COLUMNS);
}

async function fetchVendorOrdersSnapshot(env, vendorId) {
  const filter = `vendor_id=eq.${encodeURIComponent(vendorId)}`;
  return fetchOrdersSnapshot(env, VENDOR_ORDER_BASE_COLUMNS, VENDOR_ORDER_SETTLEMENT_COLUMNS, filter);
}

async function trackOrder(env, orderCode, emailHash) {
  const keys = [];
  if (env.SUPABASE_SERVICE_ROLE_KEY) keys.push(env.SUPABASE_SERVICE_ROLE_KEY);
  if (env.SUPABASE_ANON_KEY && env.SUPABASE_ANON_KEY !== env.SUPABASE_SERVICE_ROLE_KEY) {
    keys.push(env.SUPABASE_ANON_KEY);
  }

  let lastStatus = 0;
  for (const key of keys) {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/track_zelo_order`, {
      method: "POST",
      headers: keyHeaders(key),
      body: JSON.stringify({ p_order_code: orderCode, p_buyer_email_hash: emailHash })
    });
    if (res.ok) return res;
    lastStatus = res.status;
    if (res.status !== 401 && res.status !== 403) break;
  }

  console.error("track_zelo_order failed:", lastStatus);
  return null;
}

async function isAdminUser(env, user) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY || !user?.id) return false;
  const res = await fetch(
    `${env.SUPABASE_URL}/rest/v1/admin_users?user_id=eq.${encodeURIComponent(user.id)}&select=user_id`,
    { headers: serviceHeaders(env) }
  );
  if (!res.ok) return false;
  const rows = await res.json();
  return Array.isArray(rows) && rows.length > 0;
}

async function tooManyDeliveryAttempts(userId, orderId) {
  if (typeof caches === "undefined" || !caches.default) return false;
  try {
    const key = new Request(
      `https://zelo-rate-limit.internal/verify-delivery/${encodeURIComponent(userId)}/${encodeURIComponent(orderId)}`
    );
    const hit = await caches.default.match(key);
    const count = hit ? Number(await hit.text()) : 0;
    if (count >= 8) return true;
    await caches.default.put(
      key,
      new Response(String(count + 1), { headers: { "Cache-Control": "max-age=600" } })
    );
    return false;
  } catch {
    return false;
  }
}

async function tooManyRequests(scope, request, limit = 60, windowSeconds = 60) {
  if (typeof caches === "undefined" || !caches.default) return false;
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  try {
    const key = new Request(`https://zelo-rate-limit.internal/${scope}/${encodeURIComponent(ip)}`);
    const hit = await caches.default.match(key);
    const count = hit ? Number(await hit.text()) : 0;
    if (count >= limit) return true;
    await caches.default.put(
      key,
      new Response(String(count + 1), { headers: { "Cache-Control": `max-age=${windowSeconds}` } })
    );
    return false;
  } catch {
    return false;
  }
}

function isValidReference(ref) {
  return typeof ref === "string" && /^[A-Za-z0-9_-]{6,120}$/.test(ref.trim());
}

function isValidAccountNumber(acct) {
  return typeof acct === "string" && /^\d{10}$/.test(acct.trim());
}

function isValidBankCode(code) {
  return typeof code === "string" && /^[A-Za-z0-9_-]{2,20}$/.test(code.trim());
}

function randomDeliveryCode() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
}

function randomOrderCode() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return `ZLO-${100000 + (buf[0] % 900000)}`;
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text.toLowerCase().trim());
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Phone(phone) {
  let digits = String(phone || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("234") && digits.length >= 13) digits = `0${digits.slice(3)}`;
  return sha256Hex(digits);
}

function randomHexToken(byteLength = 24) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map(b => b.toString(16).padStart(2, "0")).join("");
}

function randomCheckoutReference() {
  return `ZLO-${Date.now().toString(36).toUpperCase()}-${randomHexToken(8).toUpperCase()}`;
}

function normalizeReferralCode(value) {
  const code = String(value || "").trim().toUpperCase();
  return /^[A-Z0-9-]{4,40}$/.test(code) ? code : "";
}

function buyerIdentityFilter(emailHash, phoneHash) {
  const filters = [];
  if (emailHash) filters.push(`buyer_email_hash.eq.${emailHash}`);
  if (phoneHash) filters.push(`buyer_phone_hash.eq.${phoneHash}`);
  return filters.length ? filters.join(",") : "";
}

async function countDeliveredOrders(env, emailHash, phoneHash) {
  const orFilter = buyerIdentityFilter(emailHash, phoneHash);
  if (!orFilter) return 0;
  const res = await fetch(
    `${env.SUPABASE_URL}/rest/v1/orders?select=id&dispatch_status=eq.delivered&or=(${encodeURIComponent(orFilter)})&limit=1000`,
    { headers: serviceHeaders(env) }
  );
  if (!res.ok) {
    console.warn("delivered order count failed:", res.status);
    return 0;
  }
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) ? rows.length : 0;
}

async function getLoyaltyProgress(env, emailHash, phoneHash) {
  const deliveredCount = await countDeliveredOrders(env, emailHash, phoneHash);
  const remainder = deliveredCount % LOYALTY_ORDER_INTERVAL;
  return {
    deliveredCount,
    nextRewardIn: remainder === 0 ? LOYALTY_ORDER_INTERVAL : LOYALTY_ORDER_INTERVAL - remainder,
    rewardNaira: LOYALTY_DELIVERY_DISCOUNT_NAIRA
  };
}

async function fetchAvailableCredit(env, emailHash, phoneHash) {
  const orFilter = buyerIdentityFilter(emailHash, phoneHash);
  if (!orFilter) return null;
  const res = await fetch(
    `${env.SUPABASE_URL}/rest/v1/zelo_delivery_credits?select=id,amount_naira,source,expires_at&status=eq.available&or=(${encodeURIComponent(orFilter)})&order=created_at.asc&limit=5`,
    { headers: serviceHeaders(env) }
  );
  if (!res.ok) {
    if (res.status !== 404) console.warn("delivery credit lookup failed:", res.status);
    return null;
  }
  const rows = await res.json().catch(() => []);
  if (!Array.isArray(rows)) return null;
  const now = Date.now();
  return rows.find(row => !row.expires_at || new Date(row.expires_at).getTime() > now) || null;
}

async function markCreditUsed(env, creditId, orderCode) {
  if (!creditId) return false;
  const res = await fetch(
    `${env.SUPABASE_URL}/rest/v1/zelo_delivery_credits?id=eq.${encodeURIComponent(creditId)}&status=eq.available`,
    {
      method: "PATCH",
      headers: { ...serviceHeaders(env), Prefer: "return=representation" },
      body: JSON.stringify({
        status: "used",
        used_at: new Date().toISOString(),
        used_order_code: orderCode
      })
    }
  );
  if (!res.ok) {
    console.warn("delivery credit claim failed:", res.status);
    return false;
  }
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) && rows.length > 0;
}

async function getOrCreateReferralCode(env, emailHash, phoneHash) {
  const ownerFilters = [];
  if (emailHash) ownerFilters.push(`owner_email_hash.eq.${emailHash}`);
  if (phoneHash) ownerFilters.push(`owner_phone_hash.eq.${phoneHash}`);
  const orFilter = ownerFilters.join(",");
  if (!orFilter) return "";
  const existingRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/zelo_referral_codes?select=code&or=(${encodeURIComponent(orFilter)})&limit=1`,
    { headers: serviceHeaders(env) }
  );
  if (existingRes.ok) {
    const rows = await existingRes.json().catch(() => []);
    if (Array.isArray(rows) && rows[0]?.code) return rows[0].code;
  }

  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (let attempt = 0; attempt < 3; attempt++) {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    const code = `ZELO-${Array.from(bytes).map(b => alphabet[b % alphabet.length]).join("")}`;
    const insertRes = await fetch(`${env.SUPABASE_URL}/rest/v1/zelo_referral_codes`, {
      method: "POST",
      headers: { ...serviceHeaders(env), Prefer: "return=minimal" },
      body: JSON.stringify({
        code,
        owner_email_hash: emailHash || null,
        owner_phone_hash: phoneHash || null
      })
    });
    if (insertRes.ok) return code;
  }
  console.warn("referral code creation failed");
  return "";
}

async function getReferralCodeRow(env, code) {
  if (!code) return null;
  const res = await fetch(
    `${env.SUPABASE_URL}/rest/v1/zelo_referral_codes?code=eq.${encodeURIComponent(code)}&select=code,owner_email_hash,owner_phone_hash&limit=1`,
    { headers: serviceHeaders(env) }
  );
  if (!res.ok) return null;
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) ? rows[0] || null : null;
}

async function issueDeliveryCredit(env, { emailHash, phoneHash, amountNaira, source, sourceKey }) {
  if (!emailHash && !phoneHash) return false;
  const res = await fetch(
    `${env.SUPABASE_URL}/rest/v1/zelo_delivery_credits?on_conflict=source_key`,
    {
      method: "POST",
      headers: { ...serviceHeaders(env), Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify({
        buyer_email_hash: emailHash || null,
        buyer_phone_hash: phoneHash || null,
        amount_naira: amountNaira,
        source,
        source_key: sourceKey,
        status: "available"
      })
    }
  );
  if (!res.ok) {
    console.warn("delivery credit insert failed:", res.status);
    return false;
  }
  return true;
}

async function processDeliveryRewards(env, order) {
  const emailHash = order?.buyer_email_hash || "";
  const phoneHash = order?.buyer_phone_hash || "";
  if (!emailHash && !phoneHash) return;

  const deliveredCount = await countDeliveredOrders(env, emailHash, phoneHash);
  if (deliveredCount > 0 && deliveredCount % LOYALTY_ORDER_INTERVAL === 0) {
    await issueDeliveryCredit(env, {
      emailHash,
      phoneHash,
      amountNaira: LOYALTY_DELIVERY_DISCOUNT_NAIRA,
      source: "loyalty",
      sourceKey: `loyalty:${emailHash || phoneHash}:${deliveredCount}`
    });
  }

  if (deliveredCount !== 1 || !order.referred_by_code) return;
  const referral = await getReferralCodeRow(env, order.referred_by_code);
  if (!referral) return;
  const selfReferral =
    (referral.owner_email_hash && referral.owner_email_hash === emailHash) ||
    (referral.owner_phone_hash && referral.owner_phone_hash === phoneHash);
  if (selfReferral) return;

  await issueDeliveryCredit(env, {
    emailHash: referral.owner_email_hash,
    phoneHash: referral.owner_phone_hash,
    amountNaira: REFERRAL_DELIVERY_DISCOUNT_NAIRA,
    source: "referral",
    sourceKey: `referral:${order.id}`
  });
}

async function loadGroupCart(env, token) {
  const safeToken = String(token || "").trim().toLowerCase();
  if (!/^[a-f0-9]{32,64}$/i.test(safeToken)) return null;
  const cartRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/zelo_group_carts?token=eq.${encodeURIComponent(safeToken)}&select=id,token,vendor_id,vendor_slug,created_at,updated_at,expires_at&limit=1`,
    { headers: serviceHeaders(env) }
  );
  if (!cartRes.ok) return null;
  const carts = await cartRes.json().catch(() => []);
  const cart = Array.isArray(carts) ? carts[0] : null;
  if (!cart) return null;
  if (cart.expires_at && new Date(cart.expires_at).getTime() < Date.now()) return null;

  const itemsRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/zelo_group_cart_items?cart_id=eq.${encodeURIComponent(cart.id)}&select=id,product_id,product_name,unit_price,qty,added_by,seller_note,created_at&order=created_at.asc`,
    { headers: serviceHeaders(env) }
  );
  const items = itemsRes.ok ? await itemsRes.json().catch(() => []) : [];
  return { cart, items: Array.isArray(items) ? items : [] };
}

function groupQtyByProduct(items) {
  const qtyByProductId = new Map();
  for (const item of items || []) {
    const pid = String(item?.product_id || "").trim();
    const qty = Number(item?.qty || 0);
    if (!pid || !Number.isInteger(qty) || qty <= 0) continue;
    qtyByProductId.set(pid, (qtyByProductId.get(pid) || 0) + qty);
  }
  return qtyByProductId;
}

function buildGroupBreakdown(items) {
  const people = new Map();
  for (const item of items || []) {
    const name = String(item?.added_by || "Guest").trim().slice(0, 60) || "Guest";
    const person = people.get(name) || { name, items: [] };
    person.items.push({
      name: item.product_name,
      qty: Number(item.qty || 0),
      price: Number(item.unit_price || 0),
      sellerNote: item.seller_note || ""
    });
    people.set(name, person);
  }
  return Array.from(people.values());
}

function publicGroupCart(group) {
  return {
    token: group.cart.token,
    vendorId: group.cart.vendor_id,
    vendorSlug: group.cart.vendor_slug,
    expiresAt: group.cart.expires_at,
    items: (group.items || []).map(item => ({
      id: item.id,
      productId: item.product_id,
      name: item.product_name,
      price: Number(item.unit_price || 0),
      qty: Number(item.qty || 0),
      addedBy: item.added_by || "Guest",
      sellerNote: item.seller_note || ""
    }))
  };
}

async function verifyPaystackTransaction(secretKey, reference, expectedAmountNaira) {
  const psRes = await fetch(
    `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
    {
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json"
      }
    }
  );

  const psData = await psRes.json();
  const tx = psData?.data;

  if (!psRes.ok || !psData?.status || tx?.status !== "success" || tx?.currency !== "NGN") {
    return { verified: false, error: "Payment not verified" };
  }

  const paidNaira = Math.round((tx.amount || 0) / 100);
  if (paidNaira < Number(expectedAmountNaira)) {
    return {
      verified: false,
      error: "Paid amount does not match expected total"
    };
  }

  return {
    verified: true,
    reference: tx.reference,
    amountNaira: paidNaira,
    paidAt: tx.paid_at,
    transactionId: tx.id || null
  };
}

function normalizeCourierTier(value) {
  const raw = typeof value === "string" ? value.trim() : "standard";
  return Object.prototype.hasOwnProperty.call(TIER_ADD_NAIRA, raw) ? raw : "standard";
}

function parseCoordinate(value, min, max) {
  if (value === null || value === undefined || value === "") {
    return { ok: true, value: null };
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < min || numeric > max) {
    return { ok: false, value: null };
  }
  return { ok: true, value: numeric };
}

function parseDeliveryCoordinates(latitude, longitude) {
  const lat = parseCoordinate(latitude, -90, 90);
  const lng = parseCoordinate(longitude, -180, 180);
  if (!lat.ok || !lng.ok) {
    return { ok: false, error: "Delivery coordinates are invalid" };
  }
  if ((lat.value === null) !== (lng.value === null)) {
    return { ok: false, error: "Both delivery latitude and longitude are required" };
  }
  return { ok: true, latitude: lat.value, longitude: lng.value };
}

function normalizeLocationText(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function findAdoEkitiLocation(text) {
  const haystack = ` ${normalizeLocationText(text)} `;
  if (haystack.trim().length < 2) return null;
  let best = null;
  for (const location of ADO_EKITI_LOCATIONS) {
    for (const alias of [location.area, ...(location.aliases || [])]) {
      const needle = normalizeLocationText(alias);
      if (!needle || !haystack.includes(` ${needle} `)) continue;
      const score = needle.length * 10 + needle.split(" ").length * 5;
      if (!best || score > best.score) best = { ...location, score };
    }
  }
  return best;
}

function resolveDeliveryCoordinates({ latitude, longitude, address, area }) {
  const parsed = parseDeliveryCoordinates(latitude, longitude);
  if (!parsed.ok) return parsed;
  if (parsed.latitude !== null) {
    return { ok: true, latitude: parsed.latitude, longitude: parsed.longitude, source: "gps" };
  }
  const match = findAdoEkitiLocation(address) || findAdoEkitiLocation(area);
  if (!match) {
    return { ok: true, latitude: null, longitude: null, source: "none" };
  }
  return {
    ok: true,
    latitude: match.latitude,
    longitude: match.longitude,
    source: "address",
    matchedArea: match.area
  };
}

function getVendorBaseFeeNaira(vendor) {
  const hasVendorFee =
    vendor?.delivery_fee !== null &&
    vendor?.delivery_fee !== undefined &&
    vendor?.delivery_fee !== "" &&
    !Number.isNaN(Number(vendor.delivery_fee));
  return hasVendorFee
    ? Math.max(0, Math.round(Number(vendor.delivery_fee)))
    : DEFAULT_VENDOR_DELIVERY_FEE_NAIRA;
}

function getVendorGpsConfig(vendor) {
  const lat = parseCoordinate(vendor?.latitude, -90, 90);
  const lng = parseCoordinate(vendor?.longitude, -180, 180);
  const radiusRaw = Number(vendor?.max_delivery_radius_km);
  const maxRadiusKm = Number.isFinite(radiusRaw) && radiusRaw > 0
    ? Math.min(radiusRaw, 100)
    : DEFAULT_MAX_DELIVERY_RADIUS_KM;
  return {
    hasCoordinates: lat.ok && lng.ok && lat.value !== null && lng.value !== null,
    latitude: lat.value,
    longitude: lng.value,
    maxRadiusKm
  };
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRadians = (value) => (value * Math.PI) / 180;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function roundDistanceKm(value) {
  return Math.round(value * 1000) / 1000;
}

function calculateDeliveryPricing({
  vendor,
  vendorBaseFeeNaira,
  courierTier,
  deliveryLatitude,
  deliveryLongitude
}) {
  const speedAddonNaira = TIER_ADD_NAIRA[courierTier] ?? 0;
  const gps = getVendorGpsConfig(vendor);

  if (!gps.hasCoordinates) {
    const deliveryFee = vendorBaseFeeNaira + speedAddonNaira;
    return {
      ok: true,
      source: "vendor_base_fallback",
      distanceKm: null,
      roadDistanceKm: null,
      deliveryFee,
      breakdown: {
        source: "vendor_base_fallback",
        reason: "vendor_coordinates_missing",
        baseFeeNaira: vendorBaseFeeNaira,
        distanceFeeNaira: vendorBaseFeeNaira,
        speedAddonNaira,
        deliveryFeeNaira: deliveryFee,
        maxRadiusKm: gps.maxRadiusKm,
        roadFactor: DELIVERY_ROAD_FACTOR
      }
    };
  }

  if (deliveryLatitude === null || deliveryLatitude === undefined ||
    deliveryLongitude === null || deliveryLongitude === undefined) {
    return {
      ok: false,
      status: 400,
      error: "Choose a delivery location or enter a nearby landmark so we can calculate the distance fee"
    };
  }

  const distanceKm = haversineKm(
    gps.latitude,
    gps.longitude,
    deliveryLatitude,
    deliveryLongitude
  );
  const roadDistanceKm = distanceKm * DELIVERY_ROAD_FACTOR;

  if (roadDistanceKm > gps.maxRadiusKm) {
    return {
      ok: false,
      status: 400,
      error: `This address is outside the store's ${gps.maxRadiusKm} km delivery radius`
    };
  }

  const rawDistanceFee =
    DELIVERY_BASE_FEE_NAIRA +
    Math.max(0, roadDistanceKm - DELIVERY_BASE_KM) * DELIVERY_PER_KM_NAIRA;
  const distanceFeeNaira =
    Math.ceil(rawDistanceFee / DELIVERY_ROUNDING_NAIRA) * DELIVERY_ROUNDING_NAIRA;
  const deliveryFee = distanceFeeNaira + speedAddonNaira;
  const roundedDistanceKm = roundDistanceKm(distanceKm);
  const roundedRoadDistanceKm = roundDistanceKm(roadDistanceKm);

  return {
    ok: true,
    source: "gps",
    distanceKm: roundedDistanceKm,
    roadDistanceKm: roundedRoadDistanceKm,
    deliveryFee,
    breakdown: {
      source: "gps",
      distanceKm: roundedDistanceKm,
      roadDistanceKm: roundedRoadDistanceKm,
      baseFeeNaira: DELIVERY_BASE_FEE_NAIRA,
      includedKm: DELIVERY_BASE_KM,
      perKmNaira: DELIVERY_PER_KM_NAIRA,
      distanceFeeNaira,
      speedAddonNaira,
      deliveryFeeNaira: deliveryFee,
      maxRadiusKm: gps.maxRadiusKm,
      roadFactor: DELIVERY_ROAD_FACTOR
    }
  };
}

function parseClockMinutes(value) {
  const match = String(value ?? "").match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function lagosClock(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Lagos",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const dayIndex = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const day = dayIndex[values.weekday];
  const minutes = Number(values.hour) * 60 + Number(values.minute);
  return { day: Number.isInteger(day) ? day : 0, minutes };
}

function isVendorOpenAt(vendor, date = new Date()) {
  if (!vendor || vendor.is_active === false) return false;
  if (vendor.is_accepting_orders === false) return false;

  const opening = parseClockMinutes(vendor.opening_time);
  const closing = parseClockMinutes(vendor.closing_time);
  const hasWorkingDays = Array.isArray(vendor.working_days);
  const workingDays = hasWorkingDays
    ? vendor.working_days.map(Number).filter(day => Number.isInteger(day) && day >= 0 && day <= 6)
    : [0, 1, 2, 3, 4, 5, 6];

  // Rows created before the availability migration have no schedule columns.
  if (opening === null && closing === null && !hasWorkingDays) return true;
  if (opening === null || closing === null) {
    const { day } = lagosClock(date);
    return workingDays.includes(day);
  }

  const { day, minutes } = lagosClock(date);
  if (opening === closing) return workingDays.includes(day);

  if (opening < closing) {
    return workingDays.includes(day) && minutes >= opening && minutes < closing;
  }

  // Overnight hours, e.g. 18:00-02:00. Early-morning minutes belong to the
  // previous day's schedule.
  if (minutes >= opening) return workingDays.includes(day);
  if (minutes < closing) return workingDays.includes((day + 6) % 7);
  return false;
}

function parseCartItems(rawItems) {
  if (!Array.isArray(rawItems)) {
    return { ok: false, status: 400, error: "Invalid cart items" };
  }

  const qtyByProductId = new Map();
  for (const item of rawItems) {
    const pid = String(item?.id ?? "").trim();
    const qty = Number(item?.qty ?? 0);
    if (!pid || !Number.isInteger(qty) || qty <= 0 || qty > 50) {
      return { ok: false, status: 400, error: "Invalid cart item quantity" };
    }
    qtyByProductId.set(pid, (qtyByProductId.get(pid) || 0) + qty);
  }

  if (qtyByProductId.size === 0) {
    return { ok: false, status: 400, error: "Cart cannot be empty" };
  }

  return { ok: true, qtyByProductId };
}

async function buildOrderQuote(env, {
  vendorId,
  deliveryZone,
  courierTier,
  qtyByProductId,
  deliveryLatitude = null,
  deliveryLongitude = null
}) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return { ok: false, status: 500, error: "Checkout service misconfigured" };
  }

  const sbHeaders = serviceHeaders(env);
  const baseVendorColumns = "id,name,delivery_fee,zone,is_active";
  const availabilityColumns = "is_accepting_orders,opening_time,closing_time,working_days";
  const vendorSelects = [
    `${baseVendorColumns},${availabilityColumns},${GPS_VENDOR_COLUMNS}`,
    `${baseVendorColumns},${GPS_VENDOR_COLUMNS}`,
    `${baseVendorColumns},${availabilityColumns}`,
    baseVendorColumns
  ];
  let vendorRes = null;
  let lastVendorDetail = "";
  for (const select of vendorSelects) {
    vendorRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/vendors?id=eq.${encodeURIComponent(vendorId)}&select=${select}`,
      { headers: sbHeaders }
    );
    if (vendorRes.ok) break;
    lastVendorDetail = (await vendorRes.text()).slice(0, 500);
  }

  if (!vendorRes?.ok) {
    console.error("checkout vendor lookup failed", {
      vendorId,
      status: vendorRes?.status,
      detail: lastVendorDetail
    });
    return { ok: false, status: 502, error: "Could not validate store" };
  }

  const vendors = await vendorRes.json();
  const vendor = Array.isArray(vendors) ? vendors[0] : null;
  if (!vendor) {
    console.error("checkout vendor not found", { vendorId });
    return { ok: false, status: 400, error: "Selected store is unavailable" };
  }
  if (vendor.is_active === false) {
    console.error("checkout vendor inactive", { vendorId, name: vendor.name });
    return { ok: false, status: 400, error: "Selected store is unavailable" };
  }
  if (!isVendorOpenAt(vendor)) {
    console.error("checkout vendor closed", {
      vendorId,
      name: vendor.name,
      isAcceptingOrders: vendor.is_accepting_orders,
      opening: vendor.opening_time,
      closing: vendor.closing_time,
      workingDays: vendor.working_days
    });
    return { ok: false, status: 400, error: "Selected store is closed right now" };
  }

  const idsParam = Array.from(qtyByProductId.keys())
    .map(id => `"${id.replaceAll('"', "")}"`)
    .join(",");
  const prodRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/products?id=in.(${encodeURIComponent(idsParam)})&vendor_id=eq.${encodeURIComponent(vendorId)}&in_stock=eq.true&select=id,name,price,category`,
    { headers: sbHeaders }
  );

  if (!prodRes.ok) {
    const detail = (await prodRes.text()).slice(0, 500);
    console.error("checkout product lookup failed", { vendorId, status: prodRes.status, detail });
    return { ok: false, status: 502, error: "Could not validate cart items" };
  }

  const dbProducts = await prodRes.json();
  if (!Array.isArray(dbProducts) || dbProducts.length !== qtyByProductId.size) {
    console.error("checkout product mismatch", {
      vendorId,
      requested: Array.from(qtyByProductId.keys()),
      found: Array.isArray(dbProducts) ? dbProducts.map(p => p.id) : null
    });
    return { ok: false, status: 400, error: "One or more items are unavailable or out of stock" };
  }

  let subtotal = 0;
  let vendorCommissionNaira = 0;
  const verifiedItems = dbProducts.map(p => {
    const qty = qtyByProductId.get(String(p.id));
    const unitPrice = Math.round(Number(p.price));
    const lineTotal = unitPrice * qty;
    const feeRate = getVendorFeeRate(p.category);
    const lineCommission = Math.round(lineTotal * feeRate);

    subtotal += lineTotal;
    vendorCommissionNaira += lineCommission;

    return {
      id: p.id,
      name: p.name,
      category: p.category || "general",
      price: unitPrice,
      qty,
      vendorFeeRate: feeRate,
      vendorCommissionNaira: lineCommission
    };
  });

  const vendorPayoutNaira = Math.max(0, subtotal - vendorCommissionNaira);
  // GPS distance pricing uses the vendor's stored pickup coordinates. If the
  // vendor has not set coordinates yet, keep the legacy base-fee fallback.
  const baseVendorFee = getVendorBaseFeeNaira(vendor);
  const pricing = calculateDeliveryPricing({
    vendor,
    vendorBaseFeeNaira: baseVendorFee,
    courierTier,
    deliveryLatitude,
    deliveryLongitude
  });
  if (!pricing.ok) return pricing;

  const deliveryFee = pricing.deliveryFee;
  const courierName = `${TIER_LABELS[courierTier]} (${deliveryZone || "Ado Ekiti"})`;
  const totalAmount = subtotal + deliveryFee + PLATFORM_FEE_NAIRA;

  return {
    ok: true,
    vendor,
    verifiedItems,
    subtotal,
    vendorCommissionNaira,
    vendorPayoutNaira,
    deliveryFee,
    deliveryDistanceKm: pricing.distanceKm,
    deliveryRoadDistanceKm: pricing.roadDistanceKm,
    deliveryFeeBreakdown: pricing.breakdown,
    deliveryPricingSource: pricing.source,
    courierName,
    totalAmount
  };
}

function constantTimeEqualHex(a, b) {
  const left = String(a || "").toLowerCase();
  const right = String(b || "").toLowerCase();
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
}

async function verifyPaystackWebhookSignature(rawBody, signature, secret) {
  if (!rawBody || !signature || !secret) return false;
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-512" },
      false,
      ["sign"]
    );
    const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
    const expected = Array.from(new Uint8Array(digest))
      .map(b => b.toString(16).padStart(2, "0"))
      .join("");
    return constantTimeEqualHex(expected, signature);
  } catch {
    return false;
  }
}

async function loadPendingCheckout(env, reference) {
  const res = await fetch(
    `${env.SUPABASE_URL}/rest/v1/zelo_pending_checkouts?reference=eq.${encodeURIComponent(reference)}&select=*&limit=1`,
    { headers: serviceHeaders(env) }
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Pending checkout lookup failed: ${res.status}`);
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) ? rows[0] || null : null;
}

async function preparePendingCheckout(env, body) {
  const vendorId = typeof body?.vendorId === "string" ? body.vendorId.trim() : "";
  const customerName = typeof body?.customerName === "string" ? body.customerName.trim() : "";
  const customerPhone = typeof body?.customerPhone === "string" ? body.customerPhone.trim() : "";
  const customerEmail = typeof body?.customerEmail === "string" ? body.customerEmail.trim() : "";
  const deliveryZone = typeof body?.deliveryZone === "string" ? body.deliveryZone.trim() : "";
  const deliveryAddress = typeof body?.deliveryAddress === "string" ? body.deliveryAddress.trim() : "";
  const riderNote = typeof body?.riderNote === "string" ? body.riderNote.trim().slice(0, 300) : "";
  const sellerNoteRaw = typeof body?.sellerNote === "string"
    ? body.sellerNote
    : (typeof body?.seller_note === "string" ? body.seller_note : "");
  const sellerNote = sellerNoteRaw.trim().slice(0, 200);
  const isGift = body?.isGift === true || body?.is_gift === true;
  const recipientName = typeof body?.recipientName === "string" ? body.recipientName.trim().slice(0, 120) : "";
  const recipientPhone = typeof body?.recipientPhone === "string" ? body.recipientPhone.trim().slice(0, 40) : "";
  const giftMessage = typeof body?.giftMessage === "string" ? body.giftMessage.trim().slice(0, 240) : "";
  const referralCode = normalizeReferralCode(body?.referralCode || body?.ref);
  const groupCartToken = typeof body?.groupCartToken === "string" ? body.groupCartToken.trim() : "";
  const coordinates = resolveDeliveryCoordinates({
    latitude: body?.deliveryLatitude,
    longitude: body?.deliveryLongitude,
    address: deliveryAddress,
    area: deliveryZone
  });

  if (!vendorId || !customerName || !customerPhone || !customerEmail || !deliveryAddress) {
    return { ok: false, status: 400, error: "Missing or invalid checkout fields" };
  }
  if (!coordinates.ok) {
    return { ok: false, status: 400, error: coordinates.error };
  }
  if (isGift && (!recipientName || !recipientPhone)) {
    return { ok: false, status: 400, error: "Recipient name and phone are required for a gift order" };
  }

  let qtyByProductId;
  let groupBreakdown = null;
  let groupCart = null;
  if (groupCartToken) {
    groupCart = await loadGroupCart(env, groupCartToken);
    if (!groupCart) return { ok: false, status: 404, error: "Group cart not found or expired" };
    if (String(groupCart.cart.vendor_id) !== String(vendorId)) {
      return { ok: false, status: 400, error: "Group cart does not match this store" };
    }
    qtyByProductId = groupQtyByProduct(groupCart.items);
    groupBreakdown = buildGroupBreakdown(groupCart.items);
    if (qtyByProductId.size === 0) {
      return { ok: false, status: 400, error: "Group cart is empty" };
    }
  } else {
    const cart = parseCartItems(body?.items);
    if (!cart.ok) return { ok: false, status: cart.status, error: cart.error };
    qtyByProductId = cart.qtyByProductId;
  }

  const courierTier = normalizeCourierTier(body?.courierTier);
  const quote = await buildOrderQuote(env, {
    vendorId,
    deliveryZone,
    courierTier,
    qtyByProductId,
    deliveryLatitude: coordinates.latitude,
    deliveryLongitude: coordinates.longitude
  });
  if (!quote.ok) return quote;

  const emailHash = await sha256Hex(customerEmail);
  const phoneHash = await sha256Phone(customerPhone);
  const loyalty = await getLoyaltyProgress(env, emailHash, phoneHash);
  const credit = await fetchAvailableCredit(env, emailHash, phoneHash);
  const discountNaira = credit
    ? Math.min(Number(credit.amount_naira) || 0, quote.deliveryFee)
    : 0;
  const totalAmount = Math.max(0, quote.totalAmount - discountNaira);

  const referralRow = referralCode ? await getReferralCodeRow(env, referralCode) : null;
  const selfReferral = referralRow
    ? (referralRow.owner_email_hash && referralRow.owner_email_hash === emailHash) ||
      (referralRow.owner_phone_hash && referralRow.owner_phone_hash === phoneHash)
    : false;
  const validReferralCode = referralRow && !selfReferral ? referralRow.code : "";
  const orderCode = randomOrderCode();
  const deliveryCode = randomDeliveryCode();
  const giftTrackToken = isGift ? randomHexToken(24) : "";

  return {
    ok: true,
    vendorId,
    vendorName: quote.vendor.name,
    amountNaira: totalAmount,
    subtotal: quote.subtotal,
    deliveryFee: quote.deliveryFee,
    deliveryDistanceKm: quote.deliveryDistanceKm,
    deliveryRoadDistanceKm: quote.deliveryRoadDistanceKm,
    deliveryFeeBreakdown: quote.deliveryFeeBreakdown,
    deliveryPricingSource: quote.deliveryPricingSource,
    discountNaira,
    platformFee: PLATFORM_FEE_NAIRA,
    totalAmount,
    courierName: quote.courierName,
    loyalty,
    payload: {
      vendorId,
      vendorName: quote.vendor.name,
      customerName,
      customerPhone,
      deliveryZone,
      deliveryAddress,
      riderNote,
      sellerNote,
      isGift,
      recipientName,
      recipientPhone,
      giftMessage,
      emailHash,
      phoneHash,
      discountNaira,
      totalAmount,
      subtotal: quote.subtotal,
      deliveryFee: quote.deliveryFee,
      deliveryDistanceKm: quote.deliveryDistanceKm,
      deliveryRoadDistanceKm: quote.deliveryRoadDistanceKm,
      deliveryFeeBreakdown: quote.deliveryFeeBreakdown,
      deliveryPricingSource: quote.deliveryPricingSource,
      vendorCommissionNaira: quote.vendorCommissionNaira,
      vendorPayoutNaira: quote.vendorPayoutNaira,
      courierName: quote.courierName,
      verifiedItems: quote.verifiedItems,
      validReferralCode,
      groupCartId: groupCart?.cart?.id || null,
      groupBreakdown,
      creditId: credit?.id || null,
      orderCode,
      deliveryCode,
      giftTrackToken,
      loyalty
    }
  };
}

function pendingCheckoutResponse(pending, overrides = {}) {
  const p = pending.payload || {};
  return {
    ok: true,
    orderCode: overrides.orderCode || p.orderCode || pending.order_code || "",
    deliveryCode: overrides.deliveryCode || p.deliveryCode || "",
    subtotal: Number(p.subtotal) || 0,
    deliveryFee: Number(p.deliveryFee) || 0,
    deliveryDistanceKm: p.deliveryDistanceKm ?? null,
    deliveryRoadDistanceKm: p.deliveryRoadDistanceKm ?? null,
    deliveryFeeBreakdown: p.deliveryFeeBreakdown || null,
    deliveryPricingSource: p.deliveryPricingSource || null,
    discountNaira: Number(p.discountNaira) || 0,
    platformFee: PLATFORM_FEE_NAIRA,
    vendorCommissionNaira: Number(p.vendorCommissionNaira) || 0,
    vendorPayoutNaira: Number(p.vendorPayoutNaira) || 0,
    totalAmount: Number(p.totalAmount) || Number(pending.amount_naira) || 0,
    courierName: p.courierName || "",
    vendorName: p.vendorName || "",
    isGift: Boolean(p.isGift),
    giftToken: p.isGift ? (p.giftTrackToken || null) : null,
    recipientName: p.isGift ? (p.recipientName || null) : null,
    loyalty: p.loyalty || null,
    referralCode: overrides.referralCode ?? pending.response?.referralCode ?? null,
    ...overrides
  };
}

async function markPendingCheckoutCompleted(env, reference, response, orderCode, transactionId) {
  const res = await fetch(
    `${env.SUPABASE_URL}/rest/v1/zelo_pending_checkouts?reference=eq.${encodeURIComponent(reference)}`,
    {
      method: "PATCH",
      headers: { ...serviceHeaders(env), Prefer: "return=minimal" },
      body: JSON.stringify({
        status: "completed",
        response,
        order_code: orderCode || null,
        paystack_transaction_id: transactionId || null,
        completed_at: new Date().toISOString()
      })
    }
  );
  if (!res.ok) {
    console.warn("pending checkout completion write failed:", res.status);
  }
}

async function patchOrderDeliveryPricing(env, sbHeaders, reference, payload) {
  const patch = {};
  const rawDistanceKm = payload?.deliveryDistanceKm;
  const distanceKm = rawDistanceKm === null || rawDistanceKm === undefined || rawDistanceKm === ""
    ? NaN
    : Number(rawDistanceKm);
  if (Number.isFinite(distanceKm) && distanceKm >= 0) patch.delivery_distance_km = distanceKm;
  if (payload?.deliveryFeeBreakdown && typeof payload.deliveryFeeBreakdown === "object") {
    patch.delivery_fee_breakdown = payload.deliveryFeeBreakdown;
  }
  if (Object.keys(patch).length === 0) return;

  try {
    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/orders?paystack_ref=eq.${encodeURIComponent(reference)}`,
      {
        method: "PATCH",
        headers: { ...sbHeaders, Prefer: "return=minimal" },
        body: JSON.stringify(patch)
      }
    );
    if (!res.ok) {
      console.warn("delivery pricing columns unavailable; distance breakdown was not stored:", res.status);
    }
  } catch (err) {
    console.warn("delivery pricing patch skipped:", err);
  }
}

async function finalizePendingCheckout(env, pending, { transactionId = null } = {}) {
  const p = pending.payload || {};
  const reference = pending.reference;

  if (pending.status === "completed") {
    return { ok: true, response: pending.response || pendingCheckoutResponse(pending) };
  }

  if (!p.vendorId || !Array.isArray(p.verifiedItems) || p.verifiedItems.length === 0) {
    return { ok: false, status: 400, error: "Checkout session is invalid" };
  }

  const sbHeaders = serviceHeaders(env);
  const existingRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/orders?paystack_ref=eq.${encodeURIComponent(reference)}&select=id&limit=1`,
    { headers: sbHeaders }
  );
  const existingOrders = existingRes.ok ? await existingRes.json().catch(() => []) : [];
  if (Array.isArray(existingOrders) && existingOrders.length > 0) {
    const response = pending.response || pendingCheckoutResponse(pending);
    await markPendingCheckoutCompleted(env, reference, response, response.orderCode, transactionId);
    return { ok: true, response };
  }

  const orderCode = p.orderCode || pending.order_code || randomOrderCode();
  const deliveryCode = p.deliveryCode || randomDeliveryCode();
  const deliveryCodeHash = await sha256Hex(deliveryCode);
  const orderDeliveryName = p.isGift ? p.recipientName : p.customerName;
  const orderDeliveryPhone = p.isGift ? p.recipientPhone : p.customerPhone;

  const rpcRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/create_zelo_order`, {
    method: "POST",
    headers: sbHeaders,
    body: JSON.stringify({
      p_buyer_email_hash: p.emailHash,
      p_courier_name: p.courierName,
      p_customer_name: orderDeliveryName,
      p_customer_phone: orderDeliveryPhone,
      p_delivery_address: p.deliveryAddress,
      p_delivery_code: deliveryCodeHash,
      p_delivery_fee: p.deliveryFee,
      p_delivery_fee_paid_on_delivery: false,
      p_delivery_zone: p.deliveryZone || "Ado-Ekiti Central",
      p_items: p.verifiedItems,
      p_order_code: orderCode,
      p_paystack_ref: reference,
      p_platform_fee: PLATFORM_FEE_NAIRA,
      p_rider_note: p.riderNote,
      p_subtotal: p.subtotal,
      p_total_amount: p.totalAmount,
      p_vendor_id: p.vendorId
    })
  });

  if (!rpcRes.ok) {
    const raceRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/orders?paystack_ref=eq.${encodeURIComponent(reference)}&select=id&limit=1`,
      { headers: sbHeaders }
    );
    const raceOrders = raceRes.ok ? await raceRes.json().catch(() => []) : [];
    if (Array.isArray(raceOrders) && raceOrders.length > 0) {
      const response = pending.response || pendingCheckoutResponse(pending, { orderCode, deliveryCode });
      await markPendingCheckoutCompleted(env, reference, response, orderCode, transactionId);
      return { ok: true, response };
    }
    console.error("create_zelo_order RPC failed for pending checkout:", rpcRes.status);
    return { ok: false, status: 500, error: "Could not record order" };
  }

  const settlementPatch = {
    vendor_commission: p.vendorCommissionNaira,
    vendor_payable: p.vendorPayoutNaira,
    payout_status: "pending",
    rider_payout_status: "pending"
  };
  const retentionPatch = {
    buyer_phone_hash: p.phoneHash || null,
    referred_by_code: p.validReferralCode || null,
    loyalty_discount_naira: p.discountNaira
  };
  if (p.isGift) {
    retentionPatch.is_gift = true;
    retentionPatch.recipient_name = p.recipientName;
    retentionPatch.recipient_phone = p.recipientPhone;
    retentionPatch.gift_message = p.giftMessage || null;
    retentionPatch.gift_track_token = p.giftTrackToken;
  }
  if (p.groupBreakdown) retentionPatch.group_breakdown = p.groupBreakdown;

  let retentionStored = false;
  try {
    const settlementRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/orders?paystack_ref=eq.${encodeURIComponent(reference)}`,
      {
        method: "PATCH",
        headers: { ...sbHeaders, Prefer: "return=minimal" },
        body: JSON.stringify({ ...settlementPatch, ...retentionPatch })
      }
    );
    if (settlementRes.ok) {
      retentionStored = true;
    } else {
      console.warn("retention columns unavailable for pending checkout; saving settlement only:", settlementRes.status);
      await fetch(
        `${env.SUPABASE_URL}/rest/v1/orders?paystack_ref=eq.${encodeURIComponent(reference)}`,
        {
          method: "PATCH",
          headers: { ...sbHeaders, Prefer: "return=minimal" },
          body: JSON.stringify(settlementPatch)
        }
      );
    }
  } catch (settlementErr) {
    console.warn("pending checkout settlement patch skipped:", settlementErr);
  }

  await patchOrderDeliveryPricing(env, sbHeaders, reference, p);

  if (p.sellerNote) {
    try {
      await fetch(
        `${env.SUPABASE_URL}/rest/v1/orders?paystack_ref=eq.${encodeURIComponent(reference)}`,
        {
          method: "PATCH",
          headers: { ...sbHeaders, Prefer: "return=minimal" },
          body: JSON.stringify({ seller_note: p.sellerNote })
        }
      );
    } catch (noteErr) {
      console.warn("pending checkout seller note skipped:", noteErr);
    }
  }

  if (p.creditId && Number(p.discountNaira) > 0) {
    try {
      await markCreditUsed(env, p.creditId, orderCode);
    } catch (creditErr) {
      console.warn("pending checkout credit claim skipped:", creditErr);
    }
  }

  if (p.groupCartId) {
    try {
      await fetch(
        `${env.SUPABASE_URL}/rest/v1/zelo_group_cart_items?cart_id=eq.${encodeURIComponent(p.groupCartId)}`,
        { method: "DELETE", headers: { ...sbHeaders, Prefer: "return=minimal" } }
      );
      await fetch(
        `${env.SUPABASE_URL}/rest/v1/zelo_group_carts?id=eq.${encodeURIComponent(p.groupCartId)}`,
        { method: "DELETE", headers: { ...sbHeaders, Prefer: "return=minimal" } }
      );
    } catch (groupErr) {
      console.warn("pending checkout group cart cleanup skipped:", groupErr);
    }
  }

  const ownReferralCode = await getOrCreateReferralCode(env, p.emailHash, p.phoneHash);
  const response = pendingCheckoutResponse(pending, {
    orderCode,
    deliveryCode,
    giftToken: retentionStored ? (p.giftTrackToken || null) : null,
    referralCode: ownReferralCode || null
  });
  await markPendingCheckoutCompleted(env, reference, response, orderCode, transactionId);
  return { ok: true, response };
}

async function cleanupPendingCheckouts(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return;
  const cutoff = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  try {
    await fetch(
      `${env.SUPABASE_URL}/rest/v1/zelo_pending_checkouts?created_at=lt.${encodeURIComponent(cutoff)}`,
      { method: "DELETE", headers: { ...serviceHeaders(env), Prefer: "return=minimal" } }
    );
  } catch (err) {
    console.warn("pending checkout cleanup skipped:", err);
  }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: getCorsHeaders(request)
      });
    }

    const url = new URL(request.url);

    if (url.pathname === "/api/health" && request.method === "GET") {
      return jsonResponse(request, { status: "ok" });
    }

    // Harmless probes for dashboard URL validation and uptime checks.
    if (url.pathname === "/api/paystack/webhook" && request.method === "GET") {
      return jsonResponse(request, { status: "ok" });
    }
    if (url.pathname === "/api/paystack/webhook" && request.method === "HEAD") {
      return new Response(null, {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          ...getCorsHeaders(request)
        }
      });
    }

    // Signed Paystack webhook. Verify against the raw body before parsing.
    // This is the recovery path when the browser callback never returns.
    if (url.pathname === "/api/paystack/webhook" && request.method === "POST") {
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY || !env.PAYSTACK_SECRET_KEY) {
        return jsonResponse(request, { error: "Webhook service misconfigured" }, 500);
      }

      const rawBody = await request.text();
      const signatures = [
        request.headers.get("paystack-signature"),
        request.headers.get("x-paystack-signature")
      ].filter(Boolean);
      const signingSecrets = [env.PAYSTACK_WEBHOOK_SECRET, env.PAYSTACK_SECRET_KEY].filter(Boolean);
      let signatureValid = false;
      for (const signature of signatures) {
        for (const secret of signingSecrets) {
          if (await verifyPaystackWebhookSignature(rawBody, signature, secret)) {
            signatureValid = true;
            break;
          }
        }
        if (signatureValid) break;
      }
      if (!signatureValid) {
        return jsonResponse(request, { error: "Invalid webhook signature" }, 401);
      }

      let event;
      try {
        event = JSON.parse(rawBody);
      } catch {
        return jsonResponse(request, { error: "Invalid webhook payload" }, 400);
      }

      if (event?.event !== "charge.success" || event?.data?.status !== "success") {
        return jsonResponse(request, { ok: true });
      }

      const reference = typeof event.data.reference === "string" ? event.data.reference.trim() : "";
      if (!isValidReference(reference)) {
        return jsonResponse(request, { error: "Invalid reference" }, 400);
      }

      const pending = await loadPendingCheckout(env, reference);
      if (!pending) {
        const orderRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/orders?paystack_ref=eq.${encodeURIComponent(reference)}&select=id&limit=1`,
          { headers: serviceHeaders(env) }
        );
        const orders = orderRes.ok ? await orderRes.json().catch(() => []) : [];
        if (!Array.isArray(orders) || orders.length === 0) {
          console.warn("paystack webhook unmatched reference:", reference);
        }
        return jsonResponse(request, { ok: true, matched: Array.isArray(orders) && orders.length > 0 });
      }

      const amountKobo = Number(event.data.amount || 0);
      const currency = String(event.data.currency || "");
      if (
        currency !== "NGN" ||
        !Number.isFinite(amountKobo) ||
        amountKobo < Number(pending.amount_naira) * 100
      ) {
        console.warn("paystack webhook amount mismatch:", reference);
        return jsonResponse(request, { error: "Payment amount does not match checkout" }, 400);
      }

      const result = await finalizePendingCheckout(env, pending, {
        transactionId: event.data.id || null
      });
      if (!result.ok) {
        return jsonResponse(request, { error: result.error }, result.status || 500);
      }
      return jsonResponse(request, { ok: true, matched: true });
    }

    // Public marketplace data. These use the service role so browser clients do
    // not depend on table-level grants or RLS policy column access.
    if (url.pathname === "/api/vendors" && request.method === "GET") {
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return jsonResponse(request, { error: "Marketplace service misconfigured" }, 500);
      }
      try {
        const lat = parseCoordinate(url.searchParams.get("buyerLat"), -90, 90);
        const lng = parseCoordinate(url.searchParams.get("buyerLng"), -180, 180);
        const buyerCoordinates = lat.ok && lng.ok && lat.value !== null && lng.value !== null
          ? { latitude: lat.value, longitude: lng.value }
          : null;
        const vendors = await fetchPublicVendors(env, buyerCoordinates);
        if (!vendors) return jsonResponse(request, { error: "Could not load stores" }, 502);
        return jsonResponse(request, vendors);
      } catch (err) {
        console.error("public vendors error:", err);
        return jsonResponse(request, { error: "Could not load stores" }, 502);
      }
    }

    if ((url.pathname === "/api/listings" || url.pathname === "/api/menu") && request.method === "GET") {
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return jsonResponse(request, { error: "Marketplace service misconfigured" }, 500);
      }
      try {
        const listings = await fetchPublicListings(env);
        if (!listings) return jsonResponse(request, { error: "Could not load listings" }, 502);
        return jsonResponse(request, listings);
      } catch (err) {
        console.error("public listings error:", err);
        return jsonResponse(request, { error: "Could not load listings" }, 502);
      }
    }

    // Authorized admin snapshot. The Worker validates admin_users membership,
    // then uses the service role so payout columns are never read directly by
    // the browser under the anon/authenticated role.
    if (url.pathname === "/api/admin/data" && request.method === "GET") {
      const auth = await requireAuthUser(request, env);
      if (!auth.ok) return jsonResponse(request, { error: auth.error }, auth.status);
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return jsonResponse(request, { error: "Admin service misconfigured" }, 500);
      }
      if (!(await isAdminUser(env, auth.user))) {
        return jsonResponse(request, { error: "You do not have permission to do that." }, 403);
      }

      try {
        const [ordersSnapshot, storesRes, productsRes] = await Promise.all([
          fetchAdminOrdersSnapshot(env),
          fetch(`${env.SUPABASE_URL}/rest/v1/vendors?select=*&order=created_at.desc`, {
            headers: serviceHeaders(env)
          }),
          fetch(`${env.SUPABASE_URL}/rest/v1/products?select=id,vendor_id,name,in_stock,created_at`, {
            headers: serviceHeaders(env)
          })
        ]);

        if (!ordersSnapshot.orders || !storesRes.ok || !productsRes.ok) {
          console.warn("admin snapshot query failed", {
            orders: Boolean(ordersSnapshot.orders),
            stores: storesRes.status,
            products: productsRes.status
          });
          return jsonResponse(request, { error: "Could not load admin data" }, 502);
        }

        const [stores, products] = await Promise.all([storesRes.json(), productsRes.json()]);
        return jsonResponse(request, {
          orders: ordersSnapshot.orders,
          stores: Array.isArray(stores) ? stores : [],
          products: Array.isArray(products) ? products : [],
          settlementReady: ordersSnapshot.settlementReady
        });
      } catch (err) {
        console.error("admin snapshot error:", err);
        return jsonResponse(request, { error: "Could not load admin data" }, 502);
      }
    }

    // Authorized vendor snapshot. Ownership is enforced by filtering on the
    // authenticated user's id before any vendor/order/product row is returned.
    if (url.pathname === "/api/vendor/data" && request.method === "GET") {
      const auth = await requireAuthUser(request, env);
      if (!auth.ok) return jsonResponse(request, { error: auth.error }, auth.status);
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return jsonResponse(request, { error: "Vendor service misconfigured" }, 500);
      }

      try {
        const vendorRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/vendors?owner_id=eq.${encodeURIComponent(auth.user.id)}&select=*&limit=1`,
          { headers: serviceHeaders(env) }
        );
        if (!vendorRes.ok) {
          console.warn("vendor snapshot vendor query failed:", vendorRes.status);
          return jsonResponse(request, { error: "Could not load vendor data" }, 502);
        }

        const vendorRows = await vendorRes.json().catch(() => []);
        const vendor = Array.isArray(vendorRows) ? vendorRows[0] : null;
        if (!vendor) {
          return jsonResponse(request, { vendor: null, products: [], orders: [], settlementReady: true });
        }

        const [productsRes, ordersSnapshot] = await Promise.all([
          fetch(
            `${env.SUPABASE_URL}/rest/v1/products?select=${PUBLIC_PRODUCT_COLUMNS}&vendor_id=eq.${encodeURIComponent(vendor.id)}&order=created_at.desc`,
            { headers: serviceHeaders(env) }
          ),
          fetchVendorOrdersSnapshot(env, vendor.id)
        ]);

        if (!productsRes.ok || !ordersSnapshot.orders) {
          console.warn("vendor snapshot query failed", {
            products: productsRes.status,
            orders: Boolean(ordersSnapshot.orders)
          });
          return jsonResponse(request, { error: "Could not load vendor data" }, 502);
        }

        const products = await productsRes.json().catch(() => []);
        const orders = ordersSnapshot.orders;
        const delivered = orders.filter(order => order.dispatch_status === "delivered");
        const pendingPayout = delivered
          .filter(order => order.payout_status !== "paid")
          .reduce((sum, order) => sum + Number(order.vendor_payable || 0), 0);
        const paidOut = delivered
          .filter(order => order.payout_status === "paid")
          .reduce((sum, order) => sum + Number(order.vendor_payable || 0), 0);

        return jsonResponse(request, {
          vendor: {
            ...vendor,
            pending_payout: Number.isFinite(pendingPayout) ? pendingPayout : 0,
            paid_out: Number.isFinite(paidOut) ? paidOut : 0
          },
          products: Array.isArray(products) ? products : [],
          orders,
          settlementReady: ordersSnapshot.settlementReady
        });
      } catch (err) {
        console.error("vendor snapshot error:", err);
        return jsonResponse(request, { error: "Could not load vendor data" }, 502);
      }
    }

    // Authenticated vendor pickup location. The portal may save a human
    // address/landmark and let the Worker resolve it to coordinates so vendors
    // never need to edit raw latitude or longitude values.
    if (url.pathname === "/api/vendor/pickup-location" && request.method === "POST") {
      const auth = await requireAuthUser(request, env);
      if (!auth.ok) return jsonResponse(request, { error: auth.error }, auth.status);
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return jsonResponse(request, { error: "Vendor service misconfigured" }, 500);
      }
      if (await tooManyRequests("vendor-location", request, 30, 60)) {
        return jsonResponse(request, { error: "Too many location updates. Try again shortly." }, 429);
      }

      try {
        const body = await request.json();
        const address = typeof body?.address === "string" ? body.address.trim().slice(0, 220) : "";
        const zone = typeof body?.zone === "string" ? body.zone.trim().slice(0, 80) : "";
        const radiusRaw = body?.maxDeliveryRadiusKm ?? body?.max_delivery_radius_km;
        const radius = radiusRaw === undefined || radiusRaw === null || radiusRaw === ""
          ? 15
          : Number(radiusRaw);
        if (!Number.isFinite(radius) || radius <= 0 || radius > 100) {
          return jsonResponse(request, { error: "Delivery radius must be between 1 and 100 km" }, 400);
        }

        const coordinates = resolveDeliveryCoordinates({
          latitude: body?.latitude ?? body?.deliveryLatitude,
          longitude: body?.longitude ?? body?.deliveryLongitude,
          address,
          area: zone
        });
        if (!coordinates.ok) {
          return jsonResponse(request, { error: coordinates.error }, 400);
        }
        if (coordinates.latitude === null || coordinates.longitude === null) {
          return jsonResponse(request, {
            error: "Add your shop street, landmark, or area so Zelo can pin your pickup location"
          }, 400);
        }

        const vendorRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/vendors?owner_id=eq.${encodeURIComponent(auth.user.id)}&select=id&limit=1`,
          { headers: serviceHeaders(env) }
        );
        if (!vendorRes.ok) {
          console.warn("vendor pickup lookup failed:", vendorRes.status);
          return jsonResponse(request, { error: "Could not load vendor profile" }, 502);
        }
        const vendorRows = await vendorRes.json().catch(() => []);
        const vendor = Array.isArray(vendorRows) ? vendorRows[0] : null;
        if (!vendor?.id) {
          return jsonResponse(request, { error: "Complete your storefront profile first" }, 404);
        }

        const patch = {
          latitude: coordinates.latitude,
          longitude: coordinates.longitude,
          max_delivery_radius_km: radius
        };
        if (address) patch.pickup_address = address;
        if (zone) patch.zone = zone;

        const savePatch = async (row) => fetch(
          `${env.SUPABASE_URL}/rest/v1/vendors?id=eq.${encodeURIComponent(vendor.id)}`,
          {
            method: "PATCH",
            headers: { ...serviceHeaders(env), Prefer: "return=minimal" },
            body: JSON.stringify(row)
          }
        );

        let updateRes = await savePatch(patch);
        if (!updateRes.ok) {
          const errorText = await updateRes.text().catch(() => "");
          if (/pickup_address/i.test(errorText) && "pickup_address" in patch) {
            const retry = { ...patch };
            delete retry.pickup_address;
            updateRes = await savePatch(retry);
          }
        }
        if (!updateRes.ok) {
          console.warn("vendor pickup update failed:", updateRes.status);
          return jsonResponse(request, { error: "Could not save pickup location" }, 502);
        }

        return jsonResponse(request, {
          ok: true,
          latitude: coordinates.latitude,
          longitude: coordinates.longitude,
          maxDeliveryRadiusKm: radius,
          pickupAddress: address || null,
          resolvedFrom: coordinates.source
        });
      } catch (err) {
        console.error("vendor pickup location error:", err);
        return jsonResponse(request, { error: "Could not save pickup location" }, 502);
      }
    }

    // 1. Verify Paystack Payment Reference (Authenticated)
    if (url.pathname === "/api/verify-payment" && request.method === "POST") {
      const auth = await requireAuthUser(request, env);
      if (!auth.ok) {
        return jsonResponse(request, { verified: false, error: auth.error }, auth.status);
      }

      if (await tooManyRequests("verify-payment", request, 30, 60)) {
        return jsonResponse(request, { verified: false, error: "Too many verification attempts. Try again shortly." }, 429);
      }

      try {
        const body = await request.json();
        const reference = typeof body?.reference === "string" ? body.reference.trim() : "";
        const expectedAmountNaira = body?.expectedAmountNaira;

        if (!isValidReference(reference)) {
          return jsonResponse(request, { verified: false, error: "Invalid payment reference" }, 400);
        }

        if (
          expectedAmountNaira !== undefined &&
          (!Number.isFinite(Number(expectedAmountNaira)) || Number(expectedAmountNaira) <= 0)
        ) {
          return jsonResponse(request, { verified: false, error: "Invalid expected amount" }, 400);
        }

        const result = await verifyPaystackTransaction(
          env.PAYSTACK_SECRET_KEY,
          reference,
          expectedAmountNaira ?? 0
        );
        if (!result.verified) {
          return jsonResponse(request, result, 400);
        }

        return jsonResponse(request, result);
      } catch (err) {
        console.error("verify-payment error:", err);
        return jsonResponse(request, { verified: false, error: "Verification service unavailable" }, 502);
      }
    }

    // 2. Create Paystack Subaccount for Vendor Payout Splits (Authenticated)
    if (url.pathname === "/api/create-subaccount" && request.method === "POST") {
      const auth = await requireAuthUser(request, env);
      if (!auth.ok) {
        return jsonResponse(request, { error: auth.error }, auth.status);
      }

      if (await tooManyRequests("create-subaccount", request, 5, 3600)) {
        return jsonResponse(request, { error: "Too many payout setup attempts. Try again later." }, 429);
      }

      try {
        const body = await request.json();
        const businessName = typeof body?.businessName === "string" ? body.businessName.trim() : "";
        const bankCode = typeof body?.bankCode === "string" ? body.bankCode.trim() : "";
        const accountNumber = typeof body?.accountNumber === "string" ? body.accountNumber.trim() : "";

        if (
          businessName.length < 2 ||
          businessName.length > 120 ||
          !isValidBankCode(bankCode) ||
          !isValidAccountNumber(accountNumber)
        ) {
          return jsonResponse(request, { error: "Invalid business name, bank code, or 10-digit account number" }, 400);
        }

        const psRes = await fetch("https://api.paystack.co/subaccount", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            business_name: businessName,
            settlement_bank: bankCode,
            account_number: accountNumber,
            percentage_charge: PAYSTACK_SUBACCOUNT_PERCENTAGE
          })
        });

        const psData = await psRes.json();
        if (!psRes.ok || !psData?.status || !psData?.data?.subaccount_code) {
          return jsonResponse(request, { error: "Could not create payout subaccount" }, 400);
        }

        return jsonResponse(request, {
          subaccountCode: psData.data.subaccount_code,
          settlementBank: psData.data.settlement_bank,
          accountNumber: psData.data.account_number
        });
      } catch (err) {
        console.error("create-subaccount error:", err);
        return jsonResponse(request, { error: "Payout service unavailable" }, 502);
      }
    }

    // 2b. Buyer order tracking (strips the delivery code before returning)
    if (url.pathname === "/api/track" && request.method === "POST") {
      if (!env.SUPABASE_URL || !(env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY)) {
        return jsonResponse(request, { error: "Tracking service misconfigured" }, 500);
      }

      if (await tooManyRequests("track", request, 60, 60)) {
        return jsonResponse(request, { error: "Too many tracking attempts. Try again shortly." }, 429);
      }

      try {
        const body = await request.json();
        const orderCode = typeof body?.orderCode === "string" ? body.orderCode.trim() : "";
        const email = typeof body?.email === "string" ? body.email.trim() : "";

        if (!orderCode || !email) {
          return jsonResponse(request, { error: "Order code and email are required" }, 400);
        }
        if (!/^[A-Za-z0-9_-]{4,40}$/.test(orderCode)) {
          return jsonResponse(request, { error: "Invalid order code" }, 400);
        }

        const emailHash = await sha256Hex(email);
        const trackRes = await trackOrder(env, orderCode, emailHash);

        if (!trackRes) {
          return jsonResponse(request, { error: "Could not load order" }, 502);
        }

        const rows = await trackRes.json();
        const sanitized = (Array.isArray(rows) ? rows : []).map((row) => {
          if (!row || typeof row !== "object") return row;
          const { delivery_code, ...safe } = row;
          return safe;
        });

        return jsonResponse(request, sanitized);
      } catch (err) {
        console.error("track error:", err);
        return jsonResponse(request, { error: "Tracking service unavailable" }, 502);
      }
    }

    // 2b-ii. Gift tracking link (token is unguessable and does not expose payment data)
    if (url.pathname === "/api/gift-track" && request.method === "POST") {
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return jsonResponse(request, { error: "Gift tracking is unavailable" }, 500);
      }
      if (await tooManyRequests("gift-track", request, 60, 60)) {
        return jsonResponse(request, { error: "Too many tracking attempts. Try again shortly." }, 429);
      }
      try {
        const body = await request.json();
        const giftToken = typeof body?.giftToken === "string" ? body.giftToken.trim().toLowerCase() : "";
        if (!/^[a-f0-9]{32,64}$/i.test(giftToken)) {
          return jsonResponse(request, { error: "Invalid gift link" }, 400);
        }

        const orderRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/orders?gift_track_token=eq.${encodeURIComponent(giftToken)}&select=id,order_code,vendor_id,dispatch_status,items,delivery_zone,courier_name,recipient_name,gift_message,created_at,delivered_at&limit=1`,
          { headers: serviceHeaders(env) }
        );
        const rows = orderRes.ok ? await orderRes.json().catch(() => []) : [];
        const order = Array.isArray(rows) ? rows[0] : null;
        if (!order) return jsonResponse(request, { error: "Gift order not found" }, 404);

        let vendorName = "";
        if (order.vendor_id) {
          const vendorRes = await fetch(
            `${env.SUPABASE_URL}/rest/v1/vendors?id=eq.${encodeURIComponent(order.vendor_id)}&select=name&limit=1`,
            { headers: serviceHeaders(env) }
          );
          const vendors = vendorRes.ok ? await vendorRes.json().catch(() => []) : [];
          vendorName = Array.isArray(vendors) ? vendors[0]?.name || "" : "";
        }

        return jsonResponse(request, {
          order_code: order.order_code,
          vendor_name: vendorName,
          dispatch_status: order.dispatch_status,
          delivery_zone: order.delivery_zone,
          courier_name: order.courier_name,
          recipient_name: order.recipient_name,
          gift_message: order.gift_message,
          created_at: order.created_at,
          delivered_at: order.delivered_at,
          items: (order.items || []).map(item => ({ name: item.name, qty: item.qty }))
        });
      } catch (err) {
        console.error("gift track error:", err);
        return jsonResponse(request, { error: "Gift tracking is unavailable" }, 502);
      }
    }

    // 2b-iii. Buyer perks: loyalty progress, available delivery credit, and
    // the buyer's own referral code. Only hashes are stored.
    if (url.pathname === "/api/buyer/perks" && request.method === "POST") {
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return jsonResponse(request, { error: "Perks service unavailable" }, 500);
      }
      if (await tooManyRequests("buyer-perks", request, 60, 60)) {
        return jsonResponse(request, { error: "Too many requests. Try again shortly." }, 429);
      }
      try {
        const body = await request.json();
        const email = typeof body?.email === "string" ? body.email.trim() : "";
        const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
        if (!email && !phone) {
          return jsonResponse(request, { error: "Email or phone is required" }, 400);
        }
        const emailHash = email ? await sha256Hex(email) : "";
        const phoneHash = await sha256Phone(phone);
        const loyalty = await getLoyaltyProgress(env, emailHash, phoneHash);
        const credit = await fetchAvailableCredit(env, emailHash, phoneHash);
        const referralCode = await getOrCreateReferralCode(env, emailHash, phoneHash);
        return jsonResponse(request, {
          ok: true,
          loyalty,
          availableCreditNaira: credit ? Math.min(Number(credit.amount_naira) || 0, LOYALTY_DELIVERY_DISCOUNT_NAIRA) : 0,
          creditSource: credit?.source || null,
          referralCode
        });
      } catch (err) {
        console.error("buyer perks error:", err);
        return jsonResponse(request, { error: "Perks service unavailable" }, 502);
      }
    }

    // 2b-iv. Shareable group carts. The cart token is the capability; items are
    // priced and validated server-side before they are stored.
    if (url.pathname === "/api/group-cart" && request.method === "POST") {
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return jsonResponse(request, { error: "Group cart service unavailable" }, 500);
      }
      if (await tooManyRequests("group-cart-create", request, 20, 60)) {
        return jsonResponse(request, { error: "Too many group orders. Try again shortly." }, 429);
      }
      try {
        const body = await request.json();
        const vendorId = typeof body?.vendorId === "string" ? body.vendorId.trim() : "";
        if (!vendorId) return jsonResponse(request, { error: "Missing vendor" }, 400);

        const vendorRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/vendors?id=eq.${encodeURIComponent(vendorId)}&select=id,slug,name,is_active&limit=1`,
          { headers: serviceHeaders(env) }
        );
        const vendors = vendorRes.ok ? await vendorRes.json().catch(() => []) : [];
        const vendor = Array.isArray(vendors) ? vendors[0] : null;
        if (!vendor || vendor.is_active === false) {
          return jsonResponse(request, { error: "Store is unavailable" }, 400);
        }

        const token = randomHexToken(24);
        const insertRes = await fetch(`${env.SUPABASE_URL}/rest/v1/zelo_group_carts`, {
          method: "POST",
          headers: { ...serviceHeaders(env), Prefer: "return=minimal" },
          body: JSON.stringify({
            token,
            vendor_id: String(vendor.id),
            vendor_slug: vendor.slug || null
          })
        });
        if (!insertRes.ok) return jsonResponse(request, { error: "Could not start group order" }, 502);
        return jsonResponse(request, {
          ok: true,
          token,
          vendorSlug: vendor.slug,
          sharePath: `/store/${encodeURIComponent(vendor.slug || "")}?cart=${token}`
        });
      } catch (err) {
        console.error("group cart create error:", err);
        return jsonResponse(request, { error: "Group cart service unavailable" }, 502);
      }
    }

    if (url.pathname === "/api/group-cart" && request.method === "GET") {
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return jsonResponse(request, { error: "Group cart service unavailable" }, 500);
      }
      const token = url.searchParams.get("token") || "";
      const group = await loadGroupCart(env, token);
      if (!group) return jsonResponse(request, { error: "Group cart not found or expired" }, 404);
      return jsonResponse(request, { ok: true, cart: publicGroupCart(group) });
    }

    if (url.pathname === "/api/group-cart/items" && request.method === "POST") {
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return jsonResponse(request, { error: "Group cart service unavailable" }, 500);
      }
      if (await tooManyRequests("group-cart-items", request, 120, 60)) {
        return jsonResponse(request, { error: "Too many cart updates. Try again shortly." }, 429);
      }
      try {
        const body = await request.json();
        const token = typeof body?.token === "string" ? body.token.trim() : "";
        const action = typeof body?.action === "string" ? body.action.trim() : "add";
        const group = await loadGroupCart(env, token);
        if (!group) return jsonResponse(request, { error: "Group cart not found or expired" }, 404);

        if (action === "clear") {
          const clearRes = await fetch(
            `${env.SUPABASE_URL}/rest/v1/zelo_group_cart_items?cart_id=eq.${encodeURIComponent(group.cart.id)}`,
            { method: "DELETE", headers: { ...serviceHeaders(env), Prefer: "return=minimal" } }
          );
          if (!clearRes.ok) return jsonResponse(request, { error: "Could not clear group cart" }, 502);
          const updated = await loadGroupCart(env, token);
          return jsonResponse(request, { ok: true, cart: updated ? publicGroupCart(updated) : null });
        }

        if (action === "remove") {
          const itemId = typeof body?.itemId === "string" ? body.itemId.trim() : "";
          if (!itemId) return jsonResponse(request, { error: "Missing cart item" }, 400);
          const delRes = await fetch(
            `${env.SUPABASE_URL}/rest/v1/zelo_group_cart_items?id=eq.${encodeURIComponent(itemId)}&cart_id=eq.${encodeURIComponent(group.cart.id)}`,
            { method: "DELETE", headers: { ...serviceHeaders(env), Prefer: "return=minimal" } }
          );
          if (!delRes.ok) return jsonResponse(request, { error: "Could not remove item" }, 502);
          const updated = await loadGroupCart(env, token);
          return jsonResponse(request, { ok: true, cart: updated ? publicGroupCart(updated) : null });
        }

        if (action === "set") {
          const itemId = typeof body?.itemId === "string" ? body.itemId.trim() : "";
          const qty = Number(body?.qty ?? 0);
          if (!itemId || !Number.isInteger(qty) || qty <= 0 || qty > 50) {
            return jsonResponse(request, { error: "Invalid cart item quantity" }, 400);
          }
          const patchRes = await fetch(
            `${env.SUPABASE_URL}/rest/v1/zelo_group_cart_items?id=eq.${encodeURIComponent(itemId)}&cart_id=eq.${encodeURIComponent(group.cart.id)}`,
            {
              method: "PATCH",
              headers: { ...serviceHeaders(env), Prefer: "return=minimal" },
              body: JSON.stringify({ qty, updated_at: new Date().toISOString() })
            }
          );
          if (!patchRes.ok) return jsonResponse(request, { error: "Could not update item" }, 502);
          const updated = await loadGroupCart(env, token);
          return jsonResponse(request, { ok: true, cart: updated ? publicGroupCart(updated) : null });
        }

        const productId = typeof body?.productId === "string" ? body.productId.trim() : "";
        const qty = Number(body?.qty ?? 1);
        const addedBy = (typeof body?.addedBy === "string" ? body.addedBy.trim() : "").slice(0, 60) || "Guest";
        const sellerNote = (typeof body?.sellerNote === "string" ? body.sellerNote.trim() : "").slice(0, 200);
        if (!productId || !Number.isInteger(qty) || qty <= 0 || qty > 50) {
          return jsonResponse(request, { error: "Invalid group cart item" }, 400);
        }

        const productRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/products?id=eq.${encodeURIComponent(productId)}&vendor_id=eq.${encodeURIComponent(group.cart.vendor_id)}&in_stock=eq.true&select=id,name,price&limit=1`,
          { headers: serviceHeaders(env) }
        );
        const products = productRes.ok ? await productRes.json().catch(() => []) : [];
        const product = Array.isArray(products) ? products[0] : null;
        if (!product) return jsonResponse(request, { error: "Item is unavailable" }, 400);

        const existingFilter = sellerNote
          ? `seller_note=eq.${encodeURIComponent(sellerNote)}`
          : "seller_note=is.null";
        const existingRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/zelo_group_cart_items?cart_id=eq.${encodeURIComponent(group.cart.id)}&product_id=eq.${encodeURIComponent(productId)}&added_by=eq.${encodeURIComponent(addedBy)}&${existingFilter}&select=id,qty&limit=1`,
          { headers: serviceHeaders(env) }
        );
        const existingRows = existingRes.ok ? await existingRes.json().catch(() => []) : [];
        const existing = Array.isArray(existingRows) ? existingRows[0] : null;

        if (existing) {
          const nextQty = Math.min(50, Number(existing.qty || 0) + qty);
          const patchRes = await fetch(
            `${env.SUPABASE_URL}/rest/v1/zelo_group_cart_items?id=eq.${encodeURIComponent(existing.id)}`,
            {
              method: "PATCH",
              headers: { ...serviceHeaders(env), Prefer: "return=minimal" },
              body: JSON.stringify({ qty: nextQty, updated_at: new Date().toISOString() })
            }
          );
          if (!patchRes.ok) return jsonResponse(request, { error: "Could not update item" }, 502);
        } else {
          const insertRes = await fetch(`${env.SUPABASE_URL}/rest/v1/zelo_group_cart_items`, {
            method: "POST",
            headers: { ...serviceHeaders(env), Prefer: "return=minimal" },
            body: JSON.stringify({
              cart_id: group.cart.id,
              product_id: String(product.id),
              product_name: product.name,
              unit_price: Math.round(Number(product.price) || 0),
              qty,
              added_by: addedBy,
              seller_note: sellerNote || null
            })
          });
          if (!insertRes.ok) return jsonResponse(request, { error: "Could not add item" }, 502);
        }

        await fetch(
          `${env.SUPABASE_URL}/rest/v1/zelo_group_carts?id=eq.${encodeURIComponent(group.cart.id)}`,
          {
            method: "PATCH",
            headers: { ...serviceHeaders(env), Prefer: "return=minimal" },
            body: JSON.stringify({ updated_at: new Date().toISOString() })
          }
        );
        const updated = await loadGroupCart(env, token);
        return jsonResponse(request, { ok: true, cart: publicGroupCart(updated) });
      } catch (err) {
        console.error("group cart item error:", err);
        return jsonResponse(request, { error: "Group cart service unavailable" }, 502);
      }
    }

    // 2c. Server-side delivery code verification (vendor owner or admin only)
    if (url.pathname === "/api/verify-delivery" && request.method === "POST") {
      const auth = await requireAuthUser(request, env);
      if (!auth.ok) {
        return jsonResponse(request, { error: auth.error }, auth.status);
      }
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return jsonResponse(request, { error: "Delivery service misconfigured" }, 500);
      }

      try {
        const body = await request.json();
        const orderId = typeof body?.orderId === "string" ? body.orderId.trim() : "";
        const code = typeof body?.code === "string" ? body.code.trim() : "";

        if (!orderId || !/^\d{4,6}$/.test(code)) {
          return jsonResponse(request, { error: "Order id and a valid delivery code are required" }, 400);
        }

        if (await tooManyDeliveryAttempts(auth.user.id, orderId)) {
          return jsonResponse(request, { error: "Too many attempts. Try again later." }, 429);
        }

        const orderSelects = [
          "id,order_code,vendor_id,delivery_code,delivery_code_verified,buyer_email_hash,buyer_phone_hash,referred_by_code",
          "id,order_code,vendor_id,delivery_code,delivery_code_verified,buyer_email_hash"
        ];
        let order = null;
        let orderLookupOk = false;
        for (const select of orderSelects) {
          const orderRes = await fetch(
            `${env.SUPABASE_URL}/rest/v1/orders?id=eq.${encodeURIComponent(orderId)}&select=${select}`,
            { headers: serviceHeaders(env) }
          );
          if (!orderRes.ok) continue;
          orderLookupOk = true;
          const orders = await orderRes.json().catch(() => []);
          order = Array.isArray(orders) ? orders[0] || null : null;
          break;
        }
        if (!orderLookupOk) {
          return jsonResponse(request, { error: "Delivery service unavailable" }, 502);
        }
        if (!order) {
          return jsonResponse(request, { error: "Order not found" }, 404);
        }

        let allowed = await isAdminUser(env, auth.user);
        if (!allowed) {
          const vendorRes = await fetch(
            `${env.SUPABASE_URL}/rest/v1/vendors?id=eq.${encodeURIComponent(order.vendor_id)}&owner_id=eq.${encodeURIComponent(auth.user.id)}&select=id`,
            { headers: serviceHeaders(env) }
          );
          const vendors = vendorRes.ok ? await vendorRes.json() : [];
          allowed = Array.isArray(vendors) && vendors.length > 0;
        }
        if (!allowed) {
          return jsonResponse(request, { error: "Not allowed to verify this order" }, 403);
        }

        if (order.delivery_code_verified) {
          try {
            await processDeliveryRewards(env, order);
          } catch (rewardErr) {
            console.warn("delivery rewards retry skipped:", rewardErr);
          }
          return jsonResponse(request, { ok: true, alreadyVerified: true });
        }

        const codeHash = await sha256Hex(code);
        const storedCode = String(order.delivery_code || "");
        const matchesHash = DELIVERY_CODE_HASH_RE.test(storedCode);
        const matches = matchesHash ? storedCode === codeHash : storedCode === code;
        if (!matches) {
          return jsonResponse(request, { error: "Delivery code does not match" }, 400);
        }

        const updateRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/orders?id=eq.${encodeURIComponent(orderId)}`,
          {
            method: "PATCH",
            headers: { ...serviceHeaders(env), Prefer: "return=minimal" },
            body: JSON.stringify({
              // `status` is a legacy column that does not exist in the live
              // schema. Writing it made this PATCH fail with 400 even after a
              // valid delivery code was entered.
              dispatch_status: "delivered",
              delivery_code: codeHash,
              delivery_code_verified: true,
              delivered_at: new Date().toISOString()
            })
          }
        );

        if (!updateRes.ok) {
          console.error("verify-delivery update failed:", updateRes.status);
          return jsonResponse(request, { error: "Could not mark order delivered" }, 500);
        }

        try {
          await processDeliveryRewards(env, order);
        } catch (rewardErr) {
          console.warn("delivery rewards skipped:", rewardErr);
        }

        return jsonResponse(request, { ok: true });
      } catch (err) {
        console.error("verify-delivery error:", err);
        return jsonResponse(request, { error: "Delivery service unavailable" }, 502);
      }
    }

    // 3. Preflight quote: validate the vendor/cart before charging the buyer
    if (url.pathname === "/api/quote" && request.method === "POST") {
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return jsonResponse(request, { error: "Checkout service misconfigured" }, 500);
      }

      try {
        const body = await request.json();
        const vendorId = typeof body?.vendorId === "string" ? body.vendorId.trim() : "";
        const deliveryZone = typeof body?.deliveryZone === "string" ? body.deliveryZone.trim() : "";
        const deliveryAddress = typeof body?.deliveryAddress === "string" ? body.deliveryAddress.trim() : "";
        const customerEmail = typeof body?.customerEmail === "string" ? body.customerEmail.trim() : "";
        const customerPhone = typeof body?.customerPhone === "string" ? body.customerPhone.trim() : "";
        const groupCartToken = typeof body?.groupCartToken === "string" ? body.groupCartToken.trim() : "";
        const coordinates = resolveDeliveryCoordinates({
          latitude: body?.deliveryLatitude,
          longitude: body?.deliveryLongitude,
          address: deliveryAddress,
          area: deliveryZone
        });

        if (!vendorId) {
          return jsonResponse(request, { error: "Missing vendor" }, 400);
        }
        if (!coordinates.ok) {
          return jsonResponse(request, { error: coordinates.error }, 400);
        }

        if (await tooManyRequests("quote", request, 60, 60)) {
          return jsonResponse(request, { error: "Too many requests. Try again shortly." }, 429);
        }

        let qtyByProductId;
        if (groupCartToken) {
          const group = await loadGroupCart(env, groupCartToken);
          if (!group) return jsonResponse(request, { error: "Group cart not found or expired" }, 404);
          if (String(group.cart.vendor_id) !== String(vendorId)) {
            return jsonResponse(request, { error: "Group cart does not match this store" }, 400);
          }
          qtyByProductId = groupQtyByProduct( group.items );
          if (qtyByProductId.size === 0) {
            return jsonResponse(request, { error: "Group cart is empty" }, 400);
          }
        } else {
          const cart = parseCartItems(body?.items);
          if (!cart.ok) {
            return jsonResponse(request, { error: cart.error }, cart.status);
          }
          qtyByProductId = cart.qtyByProductId;
        }

        const courierTier = normalizeCourierTier(body?.courierTier);
        const quote = await buildOrderQuote(env, {
          vendorId,
          deliveryZone,
          courierTier,
          qtyByProductId,
          deliveryLatitude: coordinates.latitude,
          deliveryLongitude: coordinates.longitude
        });
        if (!quote.ok) {
          return jsonResponse(request, { error: quote.error }, quote.status);
        }

        const emailHash = customerEmail ? await sha256Hex(customerEmail) : "";
        const phoneHash = await sha256Phone(customerPhone);
        const loyalty = await getLoyaltyProgress(env, emailHash, phoneHash);
        const credit = await fetchAvailableCredit(env, emailHash, phoneHash);
        const discountNaira = credit
          ? Math.min(Number(credit.amount_naira) || 0, quote.deliveryFee)
          : 0;
        const totalAmount = Math.max(0, quote.totalAmount - discountNaira);

        return jsonResponse(request, {
          ok: true,
          vendorId: quote.vendor.id,
          vendorName: quote.vendor.name,
          subtotal: quote.subtotal,
          deliveryFee: quote.deliveryFee,
          deliveryDistanceKm: quote.deliveryDistanceKm,
          deliveryRoadDistanceKm: quote.deliveryRoadDistanceKm,
          deliveryFeeBreakdown: quote.deliveryFeeBreakdown,
          deliveryPricingSource: quote.deliveryPricingSource,
          platformFee: PLATFORM_FEE_NAIRA,
          totalAmount,
          discountNaira,
          availableCreditNaira: credit ? Math.min(Number(credit.amount_naira) || 0, LOYALTY_DELIVERY_DISCOUNT_NAIRA) : 0,
          loyalty,
          courierName: quote.courierName,
          vendorCommissionNaira: quote.vendorCommissionNaira,
          vendorPayoutNaira: quote.vendorPayoutNaira
        });
      } catch (err) {
        console.error("quote error:", err);
        return jsonResponse(request, { error: "Quote service unavailable" }, 502);
      }
    }

    // 4a. Create a pending checkout before the Paystack modal opens. The cart,
    // quote, delivery code, rewards, and gift/group metadata are frozen here so
    // the webhook can finish the order even if the browser callback is lost.
    if (url.pathname === "/api/checkout/init" && request.method === "POST") {
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return jsonResponse(request, { error: "Checkout service misconfigured" }, 500);
      }

      if (await tooManyRequests("checkout-init", request, 30, 60)) {
        return jsonResponse(request, { error: "Too many checkout attempts. Try again shortly." }, 429);
      }

      try {
        const body = await request.json();
        const prepared = await preparePendingCheckout(env, body);
        if (!prepared.ok) {
          return jsonResponse(request, { error: prepared.error }, prepared.status);
        }

        const reference = randomCheckoutReference();
        const insertRes = await fetch(`${env.SUPABASE_URL}/rest/v1/zelo_pending_checkouts`, {
          method: "POST",
          headers: { ...serviceHeaders(env), Prefer: "return=minimal" },
          body: JSON.stringify({
            reference,
            vendor_id: prepared.vendorId,
            amount_naira: prepared.amountNaira,
            payload: prepared.payload
          })
        });

        const responseBody = {
          ok: true,
          reference,
          amountNaira: prepared.amountNaira,
          subtotal: prepared.subtotal,
          deliveryFee: prepared.deliveryFee,
          deliveryDistanceKm: prepared.deliveryDistanceKm,
          deliveryRoadDistanceKm: prepared.deliveryRoadDistanceKm,
          deliveryFeeBreakdown: prepared.deliveryFeeBreakdown,
          deliveryPricingSource: prepared.deliveryPricingSource,
          discountNaira: prepared.discountNaira,
          platformFee: prepared.platformFee,
          totalAmount: prepared.totalAmount,
          courierName: prepared.courierName,
          vendorName: prepared.vendorName,
          loyalty: prepared.loyalty
        };

        if (!insertRes.ok) {
          // Keep checkout working during the window before the pending-checkout
          // migration is applied. The browser falls back to /api/checkout.
          console.error("pending checkout insert failed:", insertRes.status);
          return jsonResponse(request, { ...responseBody, pending: false });
        }

        return jsonResponse(request, { ...responseBody, pending: true });
      } catch (err) {
        console.error("checkout init error:", err);
        return jsonResponse(request, { error: "Checkout service unavailable" }, 502);
      }
    }

    // 4b. Finish a pending checkout after Paystack returns, or when the buyer
    // refreshes after a dropped callback. Idempotent by paystack reference.
    if (url.pathname === "/api/checkout/complete" && request.method === "POST") {
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY || !env.PAYSTACK_SECRET_KEY) {
        return jsonResponse(request, { error: "Checkout service misconfigured" }, 500);
      }

      if (await tooManyRequests("checkout-complete", request, 30, 60)) {
        return jsonResponse(request, { error: "Too many checkout attempts. Try again shortly." }, 429);
      }

      try {
        const body = await request.json();
        const reference = typeof body?.reference === "string" ? body.reference.trim() : "";
        if (!isValidReference(reference)) {
          return jsonResponse(request, { error: "Invalid payment reference" }, 400);
        }

        const pending = await loadPendingCheckout(env, reference);
        if (!pending) {
          return jsonResponse(request, { error: "Checkout session not found or expired" }, 404);
        }
        if (pending.status === "completed") {
          return jsonResponse(request, pending.response || pendingCheckoutResponse(pending));
        }

        const verified = await verifyPaystackTransaction(
          env.PAYSTACK_SECRET_KEY,
          reference,
          pending.amount_naira
        );
        if (!verified.verified) {
          return jsonResponse(request, { error: verified.error || "Payment verification failed" }, 400);
        }

        const result = await finalizePendingCheckout(env, pending, {
          transactionId: verified.transactionId || null
        });
        if (!result.ok) {
          return jsonResponse(request, { error: result.error }, result.status || 500);
        }
        return jsonResponse(request, result.response);
      } catch (err) {
        console.error("checkout complete error:", err);
        return jsonResponse(request, { error: "Checkout service unavailable" }, 502);
      }
    }

    // 4. Server-Authoritative Checkout: Price & Category Fee from DB, Verify Paystack, Create Order
    if (url.pathname === "/api/checkout" && request.method === "POST") {
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        console.error("Missing Supabase secrets for checkout");
        return jsonResponse(request, { error: "Checkout service misconfigured" }, 500);
      }

      if (await tooManyRequests("checkout", request, 30, 60)) {
        return jsonResponse(request, { error: "Too many checkout attempts. Try again shortly." }, 429);
      }

      try {
        const body = await request.json();
        const reference = typeof body?.reference === "string" ? body.reference.trim() : "";
        const vendorId = typeof body?.vendorId === "string" ? body.vendorId.trim() : "";
        const customerName = typeof body?.customerName === "string" ? body.customerName.trim() : "";
        const customerPhone = typeof body?.customerPhone === "string" ? body.customerPhone.trim() : "";
        const customerEmail = typeof body?.customerEmail === "string" ? body.customerEmail.trim() : "";
        const deliveryZone = typeof body?.deliveryZone === "string" ? body.deliveryZone.trim() : "";
        const deliveryAddress = typeof body?.deliveryAddress === "string" ? body.deliveryAddress.trim() : "";
        const riderNote = typeof body?.riderNote === "string" ? body.riderNote.trim().slice(0, 300) : "";
        const sellerNoteRaw = typeof body?.sellerNote === "string"
          ? body.sellerNote
          : (typeof body?.seller_note === "string" ? body.seller_note : "");
        const sellerNote = sellerNoteRaw.trim().slice(0, 200);
        const isGift = body?.isGift === true || body?.is_gift === true;
        const recipientName = typeof body?.recipientName === "string" ? body.recipientName.trim().slice(0, 120) : "";
        const recipientPhone = typeof body?.recipientPhone === "string" ? body.recipientPhone.trim().slice(0, 40) : "";
        const giftMessage = typeof body?.giftMessage === "string" ? body.giftMessage.trim().slice(0, 240) : "";
        const referralCode = normalizeReferralCode(body?.referralCode || body?.ref);
        const groupCartToken = typeof body?.groupCartToken === "string" ? body.groupCartToken.trim() : "";
        const coordinates = resolveDeliveryCoordinates({
          latitude: body?.deliveryLatitude,
          longitude: body?.deliveryLongitude,
          address: deliveryAddress,
          area: deliveryZone
        });

        if (!isValidReference(reference) || !vendorId || !customerName || !customerPhone || !customerEmail || !deliveryAddress) {
          return jsonResponse(request, { error: "Missing or invalid checkout fields" }, 400);
        }
        if (!coordinates.ok) {
          return jsonResponse(request, { error: coordinates.error }, 400);
        }
        if (isGift && (!recipientName || !recipientPhone)) {
          return jsonResponse(request, { error: "Recipient name and phone are required for a gift order" }, 400);
        }

        let qtyByProductId;
        let groupBreakdown = null;
        let groupCart = null;
        if (groupCartToken) {
          groupCart = await loadGroupCart(env, groupCartToken);
          if (!groupCart) return jsonResponse(request, { error: "Group cart not found or expired" }, 404);
          if (String(groupCart.cart.vendor_id) !== String(vendorId)) {
            return jsonResponse(request, { error: "Group cart does not match this store" }, 400);
          }
          qtyByProductId = groupQtyByProduct(groupCart.items);
          groupBreakdown = buildGroupBreakdown(groupCart.items);
          if (qtyByProductId.size === 0) {
            return jsonResponse(request, { error: "Group cart is empty" }, 400);
          }
        } else {
          const cart = parseCartItems(body?.items);
          if (!cart.ok) {
            return jsonResponse(request, { error: cart.error }, cart.status);
          }
          qtyByProductId = cart.qtyByProductId;
        }

        const courierTier = normalizeCourierTier(body?.courierTier);
        const quote = await buildOrderQuote(env, {
          vendorId,
          deliveryZone,
          courierTier,
          qtyByProductId,
          deliveryLatitude: coordinates.latitude,
          deliveryLongitude: coordinates.longitude
        });
        if (!quote.ok) {
          return jsonResponse(request, { error: quote.error }, quote.status);
        }

        const emailHash = await sha256Hex(customerEmail);
        const phoneHash = await sha256Phone(customerPhone);
        const loyalty = await getLoyaltyProgress(env, emailHash, phoneHash);
        const credit = await fetchAvailableCredit(env, emailHash, phoneHash);
        const discountNaira = credit
          ? Math.min(Number(credit.amount_naira) || 0, quote.deliveryFee)
          : 0;
        const totalAmount = Math.max(0, quote.totalAmount - discountNaira);

        const {
          vendor,
          verifiedItems,
          subtotal,
          vendorCommissionNaira,
          vendorPayoutNaira,
          deliveryFee,
          courierName
        } = quote;

        const sbHeaders = serviceHeaders(env);
        const isSimulatedTest =
          env.ENVIRONMENT === "staging" &&
          String(env.PAYSTACK_SECRET_KEY || "").startsWith("sk_test_") &&
          /^PSK_TEST_\d+$/.test(reference);

        if (!isSimulatedTest) {
          const verified = await verifyPaystackTransaction(env.PAYSTACK_SECRET_KEY, reference, totalAmount);
          if (!verified.verified) {
            return jsonResponse(request, { error: verified.error || "Payment verification failed" }, 400);
          }
        }

        const existingRefRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/orders?paystack_ref=eq.${encodeURIComponent(reference)}&select=id&limit=1`,
          { headers: sbHeaders }
        );
        const existingOrders = await existingRefRes.json();
        if (existingRefRes.ok && Array.isArray(existingOrders) && existingOrders.length > 0) {
          return jsonResponse(request, { error: "Payment reference has already been used" }, 409);
        }

        const orderCode = randomOrderCode();
        const deliveryCode = randomDeliveryCode();
        const deliveryCodeHash = await sha256Hex(deliveryCode);
        const giftTrackToken = isGift ? randomHexToken(24) : "";
        const orderDeliveryName = isGift ? recipientName : customerName;
        const orderDeliveryPhone = isGift ? recipientPhone : customerPhone;
        const referralRow = referralCode ? await getReferralCodeRow(env, referralCode) : null;
        const selfReferral = referralRow
          ? (referralRow.owner_email_hash && referralRow.owner_email_hash === emailHash) ||
            (referralRow.owner_phone_hash && referralRow.owner_phone_hash === phoneHash)
          : false;
        const validReferralCode = referralRow && !selfReferral ? referralRow.code : "";

        const rpcRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/create_zelo_order`, {
          method: "POST",
          headers: sbHeaders,
          body: JSON.stringify({
            p_buyer_email_hash: emailHash,
            p_courier_name: courierName,
            p_customer_name: orderDeliveryName,
            p_customer_phone: orderDeliveryPhone,
            p_delivery_address: deliveryAddress,
            p_delivery_code: deliveryCodeHash,
            p_delivery_fee: deliveryFee,
            p_delivery_fee_paid_on_delivery: false,
            p_delivery_zone: deliveryZone || "Ado-Ekiti Central",
            p_items: verifiedItems,
            p_order_code: orderCode,
            p_paystack_ref: reference,
            p_platform_fee: PLATFORM_FEE_NAIRA,
            p_rider_note: riderNote,
            p_subtotal: subtotal,
            p_total_amount: totalAmount,
            p_vendor_id: vendorId
          })
        });

        if (!rpcRes.ok) {
          const raceRes = await fetch(
            `${env.SUPABASE_URL}/rest/v1/orders?paystack_ref=eq.${encodeURIComponent(reference)}&select=id&limit=1`,
            { headers: sbHeaders }
          );
          const raceOrders = await raceRes.json().catch(() => []);
          if (raceRes.ok && Array.isArray(raceOrders) && raceOrders.length > 0) {
            return jsonResponse(request, { error: "Payment reference has already been used" }, 409);
          }
          console.error("create_zelo_order RPC failed:", rpcRes.status);
          return jsonResponse(request, { error: "Could not record order" }, 500);
        }

        const settlementPatch = {
          vendor_commission: vendorCommissionNaira,
          vendor_payable: vendorPayoutNaira,
          payout_status: "pending",
          rider_payout_status: "pending"
        };
        const retentionPatch = {
          buyer_phone_hash: phoneHash || null,
          referred_by_code: validReferralCode || null,
          loyalty_discount_naira: discountNaira
        };
        if (isGift) {
          retentionPatch.is_gift = true;
          retentionPatch.recipient_name = recipientName;
          retentionPatch.recipient_phone = recipientPhone;
          retentionPatch.gift_message = giftMessage || null;
          retentionPatch.gift_track_token = giftTrackToken;
        }
        if (groupBreakdown) retentionPatch.group_breakdown = groupBreakdown;

        // Persist the vendor settlement and retention metadata together. If the
        // retention migration has not been applied yet, fall back to the
        // settlement-only patch so a paid order is never lost.
        let retentionStored = false;
        try {
          const settlementRes = await fetch(
            `${env.SUPABASE_URL}/rest/v1/orders?paystack_ref=eq.${encodeURIComponent(reference)}`,
            {
              method: "PATCH",
              headers: { ...sbHeaders, Prefer: "return=minimal" },
              body: JSON.stringify({ ...settlementPatch, ...retentionPatch })
            }
          );
          if (settlementRes.ok) {
            retentionStored = true;
          } else {
            console.warn("retention columns unavailable; falling back to settlement only:", settlementRes.status);
            const fallbackRes = await fetch(
              `${env.SUPABASE_URL}/rest/v1/orders?paystack_ref=eq.${encodeURIComponent(reference)}`,
              {
                method: "PATCH",
                headers: { ...sbHeaders, Prefer: "return=minimal" },
                body: JSON.stringify(settlementPatch)
              }
            );
            if (!fallbackRes.ok) {
              console.warn("order settlement columns unavailable; using payout defaults:", fallbackRes.status);
            }
          }
        } catch (settlementErr) {
          // Never fail a paid checkout because the optional settlement write
          // failed; the migration trigger and admin derivation are fallbacks.
          console.warn("order settlement patch skipped:", settlementErr);
        }

        await patchOrderDeliveryPricing(env, sbHeaders, reference, quote);

        if (sellerNote) {
          try {
            const noteRes = await fetch(
              `${env.SUPABASE_URL}/rest/v1/orders?paystack_ref=eq.${encodeURIComponent(reference)}`,
              {
                method: "PATCH",
                headers: { ...sbHeaders, Prefer: "return=minimal" },
                body: JSON.stringify({ seller_note: sellerNote })
              }
            );
            if (!noteRes.ok) {
              console.warn("seller_note column unavailable; note was not stored:", noteRes.status);
            }
          } catch (noteErr) {
            console.warn("seller note patch skipped:", noteErr);
          }
        }

        if (credit && discountNaira > 0) {
          try {
            await markCreditUsed(env, credit.id, orderCode);
          } catch (creditErr) {
            console.warn("delivery credit claim skipped:", creditErr);
          }
        }

        if (groupCart?.cart?.id) {
          try {
            await fetch(
              `${env.SUPABASE_URL}/rest/v1/zelo_group_cart_items?cart_id=eq.${encodeURIComponent(groupCart.cart.id)}`,
              { method: "DELETE", headers: { ...sbHeaders, Prefer: "return=minimal" } }
            );
            await fetch(
              `${env.SUPABASE_URL}/rest/v1/zelo_group_carts?id=eq.${encodeURIComponent(groupCart.cart.id)}`,
              { method: "DELETE", headers: { ...sbHeaders, Prefer: "return=minimal" } }
            );
          } catch (groupErr) {
            console.warn("group cart cleanup skipped:", groupErr);
          }
        }

        const ownReferralCode = await getOrCreateReferralCode(env, emailHash, phoneHash);

        return jsonResponse(request, {
          ok: true,
          orderCode,
          deliveryCode,
          subtotal,
          deliveryFee,
          deliveryDistanceKm: quote.deliveryDistanceKm,
          deliveryRoadDistanceKm: quote.deliveryRoadDistanceKm,
          deliveryFeeBreakdown: quote.deliveryFeeBreakdown,
          deliveryPricingSource: quote.deliveryPricingSource,
          discountNaira,
          platformFee: PLATFORM_FEE_NAIRA,
          vendorCommissionNaira,
          vendorPayoutNaira,
          totalAmount,
          courierName,
          vendorName: vendor.name,
          isGift,
          giftToken: retentionStored ? giftTrackToken || null : null,
          recipientName: isGift ? recipientName : null,
          loyalty,
          referralCode: ownReferralCode || null
        });
      } catch (err) {
        console.error("checkout error:", err);
        return jsonResponse(request, { error: "Checkout service unavailable" }, 502);
      }
    }

    return jsonResponse(request, { error: "Not found" }, 404);
  },

  // Scheduled cron runs every hour if configured in wrangler.toml
  async scheduled(event, env, ctx) {
    ctx.waitUntil(Promise.all([
      runPiiRedaction(env),
      cleanupPendingCheckouts(env)
    ]));
  }
};

async function runPiiRedaction(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    console.error("Missing Supabase worker secrets for PII redaction");
    return { ok: false };
  }

  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/redact_delivered_order_pii`, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json"
    },
    body: "{}"
  });

  if (!res.ok) {
    console.error("PII redaction RPC failed with status:", res.status);
    return { ok: false };
  }

  const redactedRows = await res.json();
  return { ok: true, redactedRows };
}
