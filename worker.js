const ALLOWED_ORIGINS = new Set([
  "https://zellong.workers.dev",
  "https://zeloo.zellong.workers.dev"
]);

const PLATFORM_FEE_NAIRA = 300;
const FOOD_CATEGORY_RE = /\b(food|meal|restaurant|kitchen|shawarma|snack|bakery)\b/i;
const DEFAULT_VENDOR_DELIVERY_FEE_NAIRA = 1000;

const TIER_ADD_NAIRA = { standard: 0, express: 400, bulk: 700 };
const TIER_LABELS = {
  standard: "Standard Bike Dispatch",
  express: "Express Rider",
  bulk: "Bulk / Heavy Parcel Rider"
};
const DELIVERY_CODE_HASH_RE = /^[0-9a-f]{64}$/;

const PUBLIC_VENDOR_COLUMNS = "id,name,handle,slug,bio,zone,prep_time,delivery_fee,banner_url,rating,promo,is_active,is_accepting_orders,opening_time,closing_time,working_days,created_at";
const PUBLIC_PRODUCT_COLUMNS = "id,vendor_id,name,description,price,category,image_url,in_stock,created_at";
const ADMIN_ORDER_BASE_COLUMNS = "id,vendor_id,order_code,dispatch_status,items,delivery_zone,courier_name,subtotal,total_amount,delivery_fee,buyer_name,buyer_phone,delivery_address,delivery_note,rider_info,pii_redacted,delivery_code_verified,created_at";
const ADMIN_ORDER_SETTLEMENT_COLUMNS = "vendor_commission,vendor_payable,payout_status,payout_date,rider_name,rider_phone,rider_payout_status,rider_payout_date";
const VENDOR_ORDER_BASE_COLUMNS = "id,order_code,vendor_id,dispatch_status,items,subtotal,total_amount,delivery_fee,courier_name,rider_info,delivery_code_verified,buyer_name,buyer_phone,delivery_zone,delivery_address,delivery_note,pii_redacted,created_at";
const VENDOR_ORDER_SETTLEMENT_COLUMNS = "vendor_commission,vendor_payable,payout_status,payout_date,rider_name,rider_phone";
const ORDER_NOTE_COLUMNS = "seller_note";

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

async function fetchPublicVendors(env) {
  const res = await fetch(
    `${env.SUPABASE_URL}/rest/v1/vendors?select=${PUBLIC_VENDOR_COLUMNS}&is_active=eq.true&order=created_at.desc`,
    { headers: serviceHeaders(env) }
  );
  if (!res.ok) {
    console.warn("public vendors query failed:", res.status);
    return null;
  }
  const rows = await res.json().catch(() => null);
  return Array.isArray(rows) ? rows : null;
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
    paidAt: tx.paid_at
  };
}

function normalizeCourierTier(value) {
  const raw = typeof value === "string" ? value.trim() : "standard";
  return Object.prototype.hasOwnProperty.call(TIER_ADD_NAIRA, raw) ? raw : "standard";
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

async function buildOrderQuote(env, { vendorId, deliveryZone, courierTier, qtyByProductId }) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return { ok: false, status: 500, error: "Checkout service misconfigured" };
  }

  const sbHeaders = serviceHeaders(env);
  const baseVendorColumns = "id,name,delivery_fee,zone,is_active";
  const availabilityColumns = "is_accepting_orders,opening_time,closing_time,working_days";
  let vendorRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/vendors?id=eq.${encodeURIComponent(vendorId)}&select=${baseVendorColumns},${availabilityColumns}`,
    { headers: sbHeaders }
  );

  if (!vendorRes.ok) {
    // Keep checkout working if the availability migration has not been applied.
    const detail = (await vendorRes.text()).slice(0, 500);
    console.error("checkout vendor availability lookup failed, using fallback:", {
      vendorId,
      status: vendorRes.status,
      detail
    });
    vendorRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/vendors?id=eq.${encodeURIComponent(vendorId)}&select=${baseVendorColumns}`,
      { headers: sbHeaders }
    );
  }

  if (!vendorRes.ok) {
    const detail = (await vendorRes.text()).slice(0, 500);
    console.error("checkout vendor lookup failed", { vendorId, status: vendorRes.status, detail });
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
  const hasVendorFee =
    vendor.delivery_fee !== null &&
    vendor.delivery_fee !== undefined &&
    vendor.delivery_fee !== "" &&
    !Number.isNaN(Number(vendor.delivery_fee));
  // Delivery is always the vendor's own base fee plus the selected speed tier.
  // Zone tables are not used: they caused the old hardcoded ₦600/₦800 mismatch.
  const baseVendorFee = hasVendorFee
    ? Math.max(0, Math.round(Number(vendor.delivery_fee)))
    : DEFAULT_VENDOR_DELIVERY_FEE_NAIRA;
  const deliveryFee = baseVendorFee + TIER_ADD_NAIRA[courierTier];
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
    courierName,
    totalAmount
  };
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

    // Public marketplace data. These use the service role so browser clients do
    // not depend on table-level grants or RLS policy column access.
    if (url.pathname === "/api/vendors" && request.method === "GET") {
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return jsonResponse(request, { error: "Marketplace service misconfigured" }, 500);
      }
      try {
        const vendors = await fetchPublicVendors(env);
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

    // 1. Verify Paystack Payment Reference (Authenticated)
    if (url.pathname === "/api/verify-payment" && request.method === "POST") {
      const auth = await requireAuthUser(request, env);
      if (!auth.ok) {
        return jsonResponse(request, { verified: false, error: auth.error }, auth.status);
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

      try {
        const body = await request.json();
        const businessName = typeof body?.businessName === "string" ? body.businessName.trim() : "";
        const bankCode = typeof body?.bankCode === "string" ? body.bankCode.trim() : "";
        const accountNumber = typeof body?.accountNumber === "string" ? body.accountNumber.trim() : "";
        const percentageCharge = body?.percentageCharge;

        if (
          businessName.length < 2 ||
          businessName.length > 120 ||
          !isValidBankCode(bankCode) ||
          !isValidAccountNumber(accountNumber)
        ) {
          return jsonResponse(request, { error: "Invalid business name, bank code, or 10-digit account number" }, 400);
        }

        const charge =
          typeof percentageCharge === "number" &&
          Number.isFinite(percentageCharge) &&
          percentageCharge >= 0 &&
          percentageCharge <= 50
            ? percentageCharge
            : 10;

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
            percentage_charge: charge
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

        const orderRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/orders?id=eq.${encodeURIComponent(orderId)}&select=id,vendor_id,delivery_code,delivery_code_verified`,
          { headers: serviceHeaders(env) }
        );
        const orders = orderRes.ok ? await orderRes.json() : [];
        const order = Array.isArray(orders) ? orders[0] : null;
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

        if (!vendorId) {
          return jsonResponse(request, { error: "Missing vendor" }, 400);
        }

        if (await tooManyRequests("quote", request, 60, 60)) {
          return jsonResponse(request, { error: "Too many requests. Try again shortly." }, 429);
        }

        const cart = parseCartItems(body?.items);
        if (!cart.ok) {
          return jsonResponse(request, { error: cart.error }, cart.status);
        }

        const courierTier = normalizeCourierTier(body?.courierTier);
        const quote = await buildOrderQuote(env, {
          vendorId,
          deliveryZone,
          courierTier,
          qtyByProductId: cart.qtyByProductId
        });
        if (!quote.ok) {
          return jsonResponse(request, { error: quote.error }, quote.status);
        }

        return jsonResponse(request, {
          ok: true,
          vendorId: quote.vendor.id,
          vendorName: quote.vendor.name,
          subtotal: quote.subtotal,
          deliveryFee: quote.deliveryFee,
          platformFee: PLATFORM_FEE_NAIRA,
          totalAmount: quote.totalAmount,
          courierName: quote.courierName,
          vendorCommissionNaira: quote.vendorCommissionNaira,
          vendorPayoutNaira: quote.vendorPayoutNaira
        });
      } catch (err) {
        console.error("quote error:", err);
        return jsonResponse(request, { error: "Quote service unavailable" }, 502);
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
        if (!isValidReference(reference) || !vendorId || !customerName || !customerPhone || !customerEmail || !deliveryAddress) {
          return jsonResponse(request, { error: "Missing or invalid checkout fields" }, 400);
        }

        const cart = parseCartItems(body?.items);
        if (!cart.ok) {
          return jsonResponse(request, { error: cart.error }, cart.status);
        }

        const courierTier = normalizeCourierTier(body?.courierTier);
        const quote = await buildOrderQuote(env, {
          vendorId,
          deliveryZone,
          courierTier,
          qtyByProductId: cart.qtyByProductId
        });
        if (!quote.ok) {
          return jsonResponse(request, { error: quote.error }, quote.status);
        }

        const {
          vendor,
          verifiedItems,
          subtotal,
          vendorCommissionNaira,
          vendorPayoutNaira,
          deliveryFee,
          courierName,
          totalAmount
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
        const emailHash = await sha256Hex(customerEmail);

        const rpcRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/create_zelo_order`, {
          method: "POST",
          headers: sbHeaders,
          body: JSON.stringify({
            p_buyer_email_hash: emailHash,
            p_courier_name: courierName,
            p_customer_name: customerName,
            p_customer_phone: customerPhone,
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

        // Persist the vendor settlement alongside the order. The database also
        // derives these values from items, but writing them here makes the
        // commission/payable explicit and keeps the admin payout list accurate
        // even if the trigger migration has not been applied yet.
        try {
          const settlementRes = await fetch(
            `${env.SUPABASE_URL}/rest/v1/orders?paystack_ref=eq.${encodeURIComponent(reference)}`,
            {
              method: "PATCH",
              headers: { ...sbHeaders, Prefer: "return=minimal" },
              body: JSON.stringify({
                vendor_commission: vendorCommissionNaira,
                vendor_payable: vendorPayoutNaira,
                payout_status: "pending",
                rider_payout_status: "pending"
              })
            }
          );
          if (!settlementRes.ok) {
            console.warn("order settlement columns unavailable; using payout defaults:", settlementRes.status);
          }
        } catch (settlementErr) {
          // Never fail a paid checkout because the optional settlement write
          // failed; the migration trigger and admin derivation are fallbacks.
          console.warn("order settlement patch skipped:", settlementErr);
        }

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

        return jsonResponse(request, {
          ok: true,
          orderCode,
          deliveryCode,
          subtotal,
          deliveryFee,
          platformFee: PLATFORM_FEE_NAIRA,
          vendorCommissionNaira,
          vendorPayoutNaira,
          totalAmount,
          courierName,
          vendorName: vendor.name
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
    ctx.waitUntil(runPiiRedaction(env));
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
